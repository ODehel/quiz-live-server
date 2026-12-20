import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import jwt from 'jsonwebtoken'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { connect, createServer } from 'node:net'
import { networkInterfaces, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { request as httpRequest } from 'node:http'
import { pathToFileURL } from 'node:url'
import { WebSocket } from 'ws'
import { rawDataToString } from './websocket/raw-data-to-string'
import { readDiscoveryPort, readPort } from './common/read-port'
import { freePort, startOnFreePortWith } from './test-support/hub-on-free-port'
import { filePermissionsSkipReason, restorePermissions } from './test-support/file-permissions'
import { signedToken } from './test-support/signed-token'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// `npm start` runs `tsx src/index.ts`: these tests start the same entry point in a child process
// and observe it from outside (exit code, console, open port). The rule on PORT is proved
// by read-port.test.ts; here we prove that index.ts applies it.
const TSX_CLI = resolve(__dirname, '../node_modules/tsx/dist/cli.mjs')
const INDEX = resolve(__dirname, 'index.ts')
// Preloaded into the hub (`--import`, as a file URL so that a Windows path or a space is no trouble): the machine then has no non-loopback IPv4 interface.
const LOOPBACK_ONLY_NETWORK = { NODE_OPTIONS: '--import=' + pathToFileURL(resolve(__dirname, 'test-support/loopback-only-network.mjs')).href, LOOPBACK_ONLY_NETWORK: '1' }
// Preloaded into the hub, after loopback-only-network.mjs when both are given: every port that the hub asks for is written in a file of the test,
// never on its console, and a listen asked on the port named by REDIRECTED_PORT binds a port that the system picks (src/test-support/requested-ports.mjs).
// The port redirected is the default port of the hub, read from the production rule and not written here a second time: DEFAULT_PORT below
// is the value that the CDC expects (US-001 CA-5), so that a changed default makes the tests of the default port fail without opening it.
const REQUESTED_PORTS_IMPORT = '--import=' + pathToFileURL(resolve(__dirname, 'test-support/requested-ports.mjs')).href
const JWT_SECRET = 'j'.repeat(32)
const DEFAULT_PORT = 3000
const MAX_PORT = 65535
const WAIT_MS = 20_000
const TEST_TIMEOUT_MS = 30_000

interface Exit {
    code: number | null
    signal: NodeJS.Signals | null
}

interface Hub {
    child: ChildProcess
    console: () => string
    errors: () => string
    standardOutput: () => string
    exited: Promise<Exit>
}

let workDirectory: string
let hubs: Hub[]

beforeEach(() => {
    workDirectory = mkdtempSync(join(tmpdir(), 'quiz-hub-startup-'))
    hubs = []
})

afterEach(async () => {
    hubs.forEach(killProcessTree)
    await Promise.all(hubs.map(hub => hub.exited))
    restorePermissions(workDirectory)
    rmSync(workDirectory, { recursive: true, force: true, maxRetries: 5 })
})

// The environment is explicit, so that the result depends neither on a .env nor on the machine.
// The working directory is the temporary one, so that no .env of the repository is read either.
// An override valued undefined removes the variable from the environment of the hub.
// Each hub answers the buzzers on the UDP port of the number of its HTTP port (US-023: they may be equal), unless the test names another:
// no hub of the tests binds the default discovery port of the machine, but one whose PORT is left out (''), which withRequestedPortsRecorded redirects.
function startHub(port: string, overrides: Record<string, string | undefined> = {}): Hub {
    const discoveryPort = port === '' ? {} : { DISCOVERY_PORT: port }
    const environment = { JWT_SECRET, SQLITE_DB_PATH: join(workDirectory, 'hub.db'), PORT: port, ...discoveryPort, ...overrides }
    const child = spawn(process.execPath, [TSX_CLI, INDEX], {
        cwd: workDirectory,
        env: Object.fromEntries(Object.entries(environment).filter(([, value]) => value !== undefined)),
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true
    })
    let output = ''
    let errors = ''
    let standardOutput = ''
    child.stdout?.on('data', (chunk: Buffer) => { output += chunk.toString(); standardOutput += chunk.toString() })
    child.stderr?.on('data', (chunk: Buffer) => { output += chunk.toString(); errors += chunk.toString() })
    const exited = new Promise<Exit>(done => child.on('close', (code, signal) => done({ code, signal })))
    const hub = { child, console: () => output, errors: () => errors, standardOutput: () => standardOutput, exited }
    hubs.push(hub)
    return hub
}

// What the hub left in its working directory, besides the directory of the uploads that it always creates (US-016).
function filesOfWorkDirectory(): string[] {
    return readdirSync(workDirectory).filter(name => name !== 'uploads')
}

// tsx starts the program in a second process: the whole tree must go, or a hub would stay on its port.
function killProcessTree(hub: Hub): void {
    const pid = hub.child.pid
    if (pid === undefined || hub.child.exitCode !== null || hub.child.signalCode !== null) return
    if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'])
    } else {
        try { process.kill(-pid, 'SIGKILL') } catch { /* the group is already gone */ }
    }
}

async function exitOf(hub: Hub): Promise<Exit> {
    const timeout = new Promise<'timeout'>(done => setTimeout(() => done('timeout'), WAIT_MS))
    const result = await Promise.race([hub.exited, timeout])
    if (result === 'timeout') throw new Error('The hub is still running after ' + WAIT_MS + ' ms. Console: ' + hub.console())
    return result
}

function canConnect(port: number, host = '127.0.0.1'): Promise<boolean> {
    return new Promise(done => {
        const socket = connect({ host, port })
        socket.once('connect', () => { socket.destroy(); done(true) })
        socket.once('error', () => { socket.destroy(); done(false) })
    })
}

// Fastify logs each address that the server is bound to, with the port that the system gave it, once listen has succeeded.
// Unlike a connection to the port, which another server of the run may accept, this line can only come from this hub.
function saysListeningOn(hub: Hub, port: number): boolean {
    return hub.standardOutput().includes('"Server listening at http://127.0.0.1:' + port + '"')
}

async function waitUntilListening(hub: Hub, port: number): Promise<void> {
    const deadline = Date.now() + WAIT_MS
    let stopped = false
    void hub.exited.then(() => { stopped = true })
    while (!saysListeningOn(hub, port)) {
        if (stopped) throw new Error('The hub stopped before listening on ' + port + '. Console: ' + hub.console())
        if (Date.now() > deadline) throw new Error('The hub is not listening on ' + port + ' after ' + WAIT_MS + ' ms. Console: ' + hub.console())
        await new Promise(done => setTimeout(done, 50))
    }
}

// The port accepts connections slightly before the startup messages are written: wait for the message itself.
async function waitForStandardOutput(hub: Hub, text: string): Promise<void> {
    await waitUntil(() => hub.standardOutput().includes(text), '"' + text + '" was not written on the standard output', hub)
}

async function waitUntil(condition: () => boolean, failure: string, hub: Hub): Promise<void> {
    const deadline = Date.now() + WAIT_MS
    while (!condition()) {
        if (Date.now() > deadline) throw new Error(failure + ' after ' + WAIT_MS + ' ms. Console: ' + hub.console())
        await new Promise(done => setTimeout(done, 50))
    }
}

// Starts a hub on a port that is free when probed, and waits until the hub itself says that it listens there, by the rule shared by every
// hub of the tests (startOnFreePortWith): the hub that stopped on EADDRINUSE is started again on another free port, and any other failure is
// the test's own. The console of the hub is in the failure of waitUntilListening, so in the cause of giving up.
// beforeEachAttempt prepares what the hub of an attempt reads with the port of that attempt (a .env file, say), before that hub starts.
// nextPort exists only to make the race deterministic in the tests of the helper.
function startHubOnFreePort(overrides: Record<string, string | undefined> = {},
    { nextPort = freePort, beforeEachAttempt = () => {} }: { nextPort?: () => Promise<number>, beforeEachAttempt?: (port: number) => void } = {}): Promise<{ hub: Hub, port: number }> {
    return startOnFreePortWith(port => {
        beforeEachAttempt(port)
        const hub = startHub(String(port), overrides)
        return { hub, started: waitUntilListening(hub, port) }
    }, hub => hub.errors().includes('EADDRINUSE'), nextPort)
}

// The overrides of a hub whose requested ports are read by requestedPorts() and requestedDiscoveryPorts(), and which never opens the real
// default ports (readPort({}) and readDiscoveryPort({})):
// its NODE_OPTIONS keeps the modules that the overrides already preload.
function withRequestedPortsRecorded(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
    const nodeOptions = [overrides.NODE_OPTIONS, REQUESTED_PORTS_IMPORT].filter(option => option !== undefined).join(' ')
    return { ...overrides, NODE_OPTIONS: nodeOptions, REQUESTED_PORTS_FILE: requestedPortsFile(), REDIRECTED_PORT: String(readPort({})), REDIRECTED_DISCOVERY_PORT: String(readDiscoveryPort({})) }
}

function requestedPortsFile(): string {
    return join(workDirectory, 'requested-ports')
}

// The ports that the hub asked to listen on, in order; none when it never asked. A refused hub is proved this way, by the hub itself:
// whether something answers on its port depends on the other servers of the run too.
function requestedPorts(): string[] {
    return requestedLines().filter(line => !line.startsWith(UDP_LINE))
}

// The UDP ports that the hub asked to bind, in order (US-023/CA-1): recorded in the same file, apart from the ports of listen.
function requestedDiscoveryPorts(): string[] {
    return requestedLines().filter(line => line.startsWith(UDP_LINE)).map(line => line.slice(UDP_LINE.length))
}

const UDP_LINE = 'udp/'

function requestedLines(): string[] {
    try {
        return readFileSync(requestedPortsFile(), 'utf8').split('\n').filter(line => line !== '')
    } catch {
        return []
    }
}

// The port that the system gave the hub, read in the log that Fastify writes once listen has succeeded (see saysListeningOn).
const LISTENING_ON_LOOPBACK = /"Server listening at http:\/\/127\.0\.0\.1:(\d+)"/

async function waitForBoundPort(hub: Hub): Promise<number> {
    await waitUntil(() => LISTENING_ON_LOOPBACK.test(hub.standardOutput()), 'the hub did not say that it listens', hub)
    return Number(LISTENING_ON_LOOPBACK.exec(hub.standardOutput())?.[1])
}

// The first IPv4 address that is not a loopback one: the rule of US-001 CA-3, computed here from the machine
// so that the test depends on no fixed address. Undefined when the machine has no such interface.
const FIRST_NON_LOOPBACK_IPV4 = Object.values(networkInterfaces()).flat()
    .find(entry => entry?.family === 'IPv4' && !entry.internal)?.address
const NO_NON_LOOPBACK_IPV4 = FIRST_NON_LOOPBACK_IPV4 === undefined
const SECONDS_PER_DAY = 86_400

// The startup messages are the standard output lines that are not Fastify's JSON log lines (not prescribed, see US-001):
// those say "Server listening at http://127.0.0.1:<port>" too, which the messages themselves must not.
function startupLines(hub: Hub): string[] {
    return hub.standardOutput().split(/\r?\n/).filter(line => line.trim() !== '' && !line.startsWith('{'))
}

async function waitForStartupAnnouncement(hub: Hub, port: number): Promise<void> {
    await waitUntil(() => startupLines(hub).some(line => line.includes(':' + port)), 'the startup announcement of port ' + port + ' was not written on the standard output', hub)
}

function secondsOfDay(instant: number, timeZone: string): number {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(instant))
    const part = (type: string) => Number(parts.find(candidate => candidate.type === type)?.value)
    return part('hour') * 3600 + part('minute') * 60 + part('second')
}

// Compared as seconds of the day, modulo a day, so that a window that crosses a minute, an hour or midnight is no special case.
function isInWindow(seconds: number, windowStart: number, windowEnd: number): boolean {
    const modulo = (value: number) => ((value % SECONDS_PER_DAY) + SECONDS_PER_DAY) % SECONDS_PER_DAY
    return modulo(seconds - windowStart) <= modulo(windowEnd - windowStart)
}

function writeEnvFilePort(port: number): void {
    writeFileSync(join(workDirectory, '.env'), 'PORT=' + port + '\n')
}

// A valid port that differs from the given one by construction: a second probe of a free port could give the same one.
function anotherPortThan(port: number): number {
    return port === MAX_PORT ? port - 1 : port + 1
}

describe('hub startup', () => {
    it('US-001/CA-5 listens on the port written in PORT', async () => {
        const { hub, port } = await startHubOnFreePort()

        await waitForStartupAnnouncement(hub, port)

        expect(startupLines(hub).join('\n')).toContain(':' + port)
    }, TEST_TIMEOUT_MS)

    // Whatever else listens on the machine: the hub itself is observed, through the ports that it asks for (src/test-support/requested-ports.mjs).
    // The second column lists what the console must not contain: the value itself, except for '' (in every string) and '0' (never repeated by construction, a fragile assertion).
    it.each([
        ['', []],
        ['abc', ['abc']],
        ['8080abc', ['8080abc']],
        ['65536', ['65536']],
        ['0', []]
    ])('US-001/CA-7 refuses to start when PORT is %j: exit code 1, a message naming PORT and its rule without repeating the value, and no port ever requested', async (invalidPort, valuesNotRepeated) => {
        const hub = startHub(invalidPort, withRequestedPortsRecorded())

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(hub.console()).toContain('PORT')
        expect(hub.console()).toContain('1')
        expect(hub.console()).toContain('65535')
        expect(valuesNotRepeated.filter(value => hub.console().includes(value))).toEqual([])
        expect(requestedPorts()).toEqual([])
    }, TEST_TIMEOUT_MS)

    // The hub asks for 3000 and announces it; the preloaded module has it bind another port, so that the real 3000 of the machine is neither needed nor opened.
    it('US-001/CA-5 asks to listen on port 3000 when PORT is absent, listens and announces port 3000', async () => {
        const hub = startHub('', withRequestedPortsRecorded({ PORT: undefined }))

        const boundPort = await waitForBoundPort(hub)
        await waitForStartupAnnouncement(hub, DEFAULT_PORT)

        expect(requestedPorts()).toEqual([String(DEFAULT_PORT)])
        expect(boundPort).not.toBe(DEFAULT_PORT)
        expect(await canConnect(boundPort)).toBe(true)
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-5 reads the port from a .env file in the working directory when PORT is absent from the environment', async () => {
        await startHubOnFreePort({ PORT: undefined }, { beforeEachAttempt: writeEnvFilePort })
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-5 prefers the PORT of the real environment to the PORT of the .env file', async () => {
        const { port: realPort } = await startHubOnFreePort(withRequestedPortsRecorded(), {
            beforeEachAttempt: attemptPort => {
                rmSync(requestedPortsFile(), { force: true })
                writeEnvFilePort(anotherPortThan(attemptPort))
            }
        })

        expect(requestedPorts()).toEqual([String(realPort)])
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-7 refuses to start when the .env file has an empty PORT and the environment has none', async () => {
        writeFileSync(join(workDirectory, '.env'), 'PORT=\n')
        const hub = startHub('', withRequestedPortsRecorded({ PORT: undefined }))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(hub.errors()).toMatch(/^Server starting failed: PORT /m)
        expect(requestedPorts()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-7 does not read the empty PORT of the .env file when the real environment has a valid one', async () => {
        writeFileSync(join(workDirectory, '.env'), 'PORT=\n')
        await startHubOnFreePort()
    }, TEST_TIMEOUT_MS)

    it.each([
        ['JWT_SECRET', { JWT_SECRET: 'short' }],
        ['JWT_EXPIRATION', { JWT_EXPIRATION: 'abc' }]
    ] as const)('US-001/CA-7 reports only the %s error, with exit code 1, when PORT is invalid too', async (variable, overrides) => {
        const hub = startHub('abc', withRequestedPortsRecorded(overrides))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(hub.errors()).toContain(variable)
        expect(hub.errors()).not.toContain('65535')
        expect(hub.errors().match(/Server starting failed:/g)).toHaveLength(1)
        expect(requestedPorts()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it.each(['abc', '65536'])('US-001/CA-7 writes the refusal of PORT %j on the error output and not on the standard output', async (invalidPort) => {
        const hub = startHub(invalidPort)

        await exitOf(hub)

        expect(hub.errors()).toMatch(/^Server starting failed: PORT /m)
        expect(hub.standardOutput()).not.toContain('PORT')
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-2 and CA-3 write the startup messages on the standard output and not on the error output', async () => {
        const { hub } = await startHubOnFreePort()
        await waitForStandardOutput(hub, 'Listening on')

        expect(hub.standardOutput()).toContain('Server started')
        expect(hub.standardOutput()).toContain('Listening on')
        expect(hub.errors()).not.toContain('Server started')
        expect(hub.errors()).not.toContain('Listening on')
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-1 keeps running after the announcement without a startup failure or an unhandled error on the error output', async () => {
        const { hub, port } = await startHubOnFreePort()
        await waitForStartupAnnouncement(hub, port)
        await new Promise(done => setTimeout(done, 500))

        expect(hub.child.exitCode).toBeNull()
        expect(hub.child.signalCode).toBeNull()
        const errors = withoutNodeWarnings(hub.errors())
        expect(errors).not.toMatch(STARTUP_FAILURE_MARK)
        expect(errors).not.toMatch(UNHANDLED_ERROR)
    }, TEST_TIMEOUT_MS)

    // Skipped, never silently green, when the machine has no non-loopback IPv4 interface: the rule needs one to be observed.
    it.skipIf(NO_NON_LOOPBACK_IPV4)('US-001/CA-1 listens on every IPv4 interface: the loopback and the first non-loopback address accept connections (skipped without a non-loopback IPv4 interface)', async () => {
        const { port } = await startHubOnFreePort()

        expect(await canConnect(port, '127.0.0.1')).toBe(true)
        expect(await canConnect(port, FIRST_NON_LOOPBACK_IPV4)).toBe(true)
    }, TEST_TIMEOUT_MS)

    // Fixed-offset zones without daylight saving, far from UTC: the launch time cannot be mistaken for the UTC one.
    // before is taken ahead of the first attempt: a hub started again only widens the window by seconds, far from the 11 hours at least
    // between these zones and UTC (UTC+14, UTC-11), so the launch time still cannot fall in the UTC window.
    it.each(['Pacific/Kiritimati', 'Pacific/Pago_Pago'])('US-001/CA-2 writes the launch time as HH:mm:ss in the local time of the machine, not in UTC, when TZ is %s', async (timeZone) => {
        const before = Date.now()
        const { hub, port } = await startHubOnFreePort({ TZ: timeZone })

        await waitForStartupAnnouncement(hub, port)
        const after = Date.now()

        const times = startupLines(hub).flatMap(line => line.match(/\b\d{2}:\d{2}:\d{2}\b/g) ?? [])
        expect(times).toHaveLength(1)
        const [hours = NaN, minutes = NaN, seconds = NaN] = (times[0] ?? '').split(':').map(Number)
        const displayed = hours * 3600 + minutes * 60 + seconds
        expect(isInWindow(displayed, secondsOfDay(before, timeZone), secondsOfDay(after, timeZone))).toBe(true)
        expect(isInWindow(displayed, secondsOfDay(before, 'UTC'), secondsOfDay(after, 'UTC'))).toBe(false)
    }, TEST_TIMEOUT_MS)

    // Skipped, never silently green, when the machine has no non-loopback IPv4 interface: the rule needs one to be observed.
    it.skipIf(NO_NON_LOOPBACK_IPV4)('US-001/CA-3 announces the first non-loopback IPv4 address and the port, neither 127.0.0.1 nor localhost (skipped without a non-loopback IPv4 interface)', async () => {
        const { hub, port } = await startHubOnFreePort()

        await waitForStartupAnnouncement(hub, port)

        const announced = new RegExp('(?<![\\d.])' + String(FIRST_NON_LOOPBACK_IPV4).replaceAll('.', '\\.') + ':' + port + '(?!\\d)')
        const lines = startupLines(hub)
        expect(lines.some(line => announced.test(line))).toBe(true)
        expect(lines.filter(line => line.includes('127.0.0.1') || line.toLowerCase().includes('localhost'))).toEqual([])
    }, TEST_TIMEOUT_MS)

    // Not skipped without a network interface: the interfaces seen by the hub are the ones of src/test-support/loopback-only-network.mjs (a loopback IPv4 and a non-loopback IPv6).
    // PORT absent (3000) is proved by the next test.
    it('US-001/CA-4 writes the fallback message on the standard output with localhost and the configured port when no non-loopback IPv4 interface is found', async () => {
        const { hub, port } = await startHubOnFreePort(LOOPBACK_ONLY_NETWORK)
        await waitForStartupAnnouncement(hub, port)

        expect(startupLines(hub).filter(line => line.includes('localhost:' + port))).toHaveLength(1)
        expect(startupLines(hub).filter(line => line.includes(':' + DEFAULT_PORT))).toEqual([])
        expect(hub.errors()).not.toContain('localhost')
    }, TEST_TIMEOUT_MS)

    // Never skipped: the hub asks for 3000 and binds the port that the preloaded module gives it instead, whatever holds 3000 on the machine.
    it('US-001/CA-4 and CA-5 write the fallback message with localhost and port 3000 on the standard output when PORT is absent and no non-loopback IPv4 interface is found', async () => {
        const hub = startHub('', withRequestedPortsRecorded({ ...LOOPBACK_ONLY_NETWORK, PORT: undefined }))

        await waitForBoundPort(hub)
        await waitForStartupAnnouncement(hub, DEFAULT_PORT)

        expect(requestedPorts()).toEqual([String(DEFAULT_PORT)])
        expect(startupLines(hub).filter(line => line.includes('localhost:' + DEFAULT_PORT))).toHaveLength(1)
        expect(hub.errors()).not.toContain('localhost')
    }, TEST_TIMEOUT_MS)
})

// Another process holds the port, on every IPv4 interface like the hub, until the test ends.
async function occupyPort(): Promise<{ port: number, release: () => Promise<void> }> {
    const holder = createServer()
    const port = await new Promise<number>((done, fail) => {
        holder.once('error', fail)
        holder.listen(0, '0.0.0.0', () => {
            const address = holder.address()
            done(typeof address === 'object' && address !== null ? address.port : 0)
        })
    })
    return { port, release: () => new Promise<void>(done => holder.close(() => done())) }
}

// A UDP port held by a socket of the test on every IPv4 interface, where the hub answers the buzzers (US-023/CA-1).
async function occupyUdpPort(): Promise<{ port: number, release: () => Promise<void> }> {
    const holder = createSocket('udp4')
    const listening = once(holder, 'listening')
    holder.bind({ port: 0 })
    await listening
    return { port: holder.address().port, release: () => new Promise<void>(done => holder.close(() => done())) }
}

// A UDP port that is free when probed, never the default discovery port of the hub, which a hub of the machine may hold.
async function freeUdpPort(): Promise<number> {
    for (;;) {
        const probe = await occupyUdpPort()
        await probe.release()
        if (probe.port !== readDiscoveryPort({})) return probe.port
    }
}

// Rows of every table of a database file, by table name.
function rowCounts(databasePath: string): Record<string, number> {
    const database = new Database(databasePath, { readonly: true })
    try {
        const names = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]
        return Object.fromEntries(names.map(({ name }) => [name, (database.prepare(`SELECT COUNT(*) AS count FROM ${name}`).get() as { count: number }).count]))
    } finally {
        database.close()
    }
}

// A database with the eleven accounts, made by the seed as `npm run seed` does.
function seedAccounts(databasePath: string): void {
    const environment: Record<string, string> = { SEED_PASSWORD_ADMIN: 'an-admin-password-1', BCRYPT_COST: '4', NODE_OPTIONS: '--disable-warning=DEP0205', SQLITE_DB_PATH: databasePath }
    for (let i = 1; i <= 10; i++) environment[`SEED_PASSWORD_BUZZER_${String(i).padStart(2, '0')}`] = `a-buzzer-password-${i}`
    const result = spawnSync(process.execPath, [TSX_CLI, resolve(__dirname, 'seed.ts')], { cwd: workDirectory, env: environment, encoding: 'utf8' })
    if (result.status !== 0) throw new Error('The seed failed: ' + result.stderr)
}

describe('hub startup: port already in use', () => {
    it('US-001/CA-8 refuses to start when the port is already in use: exit code 1, the system cause on the error output', async () => {
        const holder = await occupyPort()
        try {
            const hub = startHub(String(holder.port))

            const exit = await exitOf(hub)

            expectRefusedWithoutListening(hub, exit)
            expect(hub.errors()).toContain('EADDRINUSE')
        } finally {
            await holder.release()
        }
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-8 does not announce a start when the port is already in use', async () => {
        const holder = await occupyPort()
        try {
            const hub = startHub(String(holder.port))

            const exit = await exitOf(hub)

            expectRefusedWithoutListening(hub, exit)
        } finally {
            await holder.release()
        }
    }, TEST_TIMEOUT_MS)

    it.each(['absent', 'zero bytes'] as const)('US-001/CA-8 keeps the database file, with its tables empty, when it was %s and the port is already in use', async (start) => {
        const databasePath = join(workDirectory, 'left.db')
        if (start === 'zero bytes') writeFileSync(databasePath, '')
        const holder = await occupyPort()
        try {
            const hub = startHub(String(holder.port), { SQLITE_DB_PATH: databasePath })

            const exit = await exitOf(hub)

            expectRefusedWithoutListening(hub, exit)
            const counts = rowCounts(databasePath)
            expect(Object.keys(counts)).toContain('T_USER_USR')
            expect(Object.values(counts).every(count => count === 0)).toBe(true)
        } finally {
            await holder.release()
        }
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-8 keeps the accounts of a database that already exists when the port is already in use', async () => {
        const databasePath = join(workDirectory, 'accounts.db')
        seedAccounts(databasePath)
        const holder = await occupyPort()
        try {
            const hub = startHub(String(holder.port), { SQLITE_DB_PATH: databasePath })

            await exitOf(hub)

            expect(rowCounts(databasePath).T_USER_USR).toBe(11)
        } finally {
            await holder.release()
        }
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-8 starts on the next run, with the same database file, once the port is free', async () => {
        const databasePath = join(workDirectory, 'left.db')
        const holder = await occupyPort()
        try {
            await exitOf(startHub(String(holder.port), { SQLITE_DB_PATH: databasePath }))
        } finally {
            await holder.release()
        }

        await startHubOnFreePort({ SQLITE_DB_PATH: databasePath })
    }, TEST_TIMEOUT_MS)
})

// The closed list of the 25 whitespace characters of US-001/CA-10 (decision #61), by code point.
const WHITESPACE_CODE_POINTS = [0x0009, 0x000A, 0x000B, 0x000C, 0x000D, 0x0020, 0x00A0, 0x1680, ...Array.from({ length: 11 }, (_, i) => 0x2000 + i), 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF]
const codePoint = (character: string): string => 'U+' + character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')
// Every blank alone, plus the empty string and two values made of several blanks.
const BLANK_PATHS: Array<[string, string]> = [
    ['an empty string', ''],
    ...WHITESPACE_CODE_POINTS.map((point): [string, string] => [codePoint(String.fromCodePoint(point)), String.fromCodePoint(point)]),
    ['three spaces', '   '],
    ['a mix of blanks', ' \t\r\n']
]
// Not whitespace for the rule, although invisible: alone, each one is a one-character path (decision #61).
const NOT_BLANK_CHARACTERS: Array<[string, string]> = [
    ['U+200B', '\u200B'],
    ['U+0085', '\u0085'],
    ['U+180E', '\u180E']
]

// Beyond U+3100 (decision #61): none of these is in the closed list of 25 blanks, so each one alone is a one-character path.
// U+3101 is the first character above U+3100, U+FF21 a full-width letter (Basic Multilingual Plane), U+1F600 a character outside
// the BMP (two UTF-16 code units). Which characters are sampled is an implementation choice, not an observable behaviour.
const BEYOND_U3100_CHARACTERS: Array<[string, string]> = [
    ['U+3101', '\u3101'],
    ['U+FF21', '\uFF21'],
    ['U+1F600', '\u{1F600}']
]
// A file system that cannot hold a name cannot prove the test: it is skipped explicitly (title and skipIf), never faked. The probe creates the file in a temporary directory.
function filesystemKeepsTheName(character: string): boolean {
    const probeDirectory = mkdtempSync(join(tmpdir(), 'quiz-name-probe-'))
    try {
        writeFileSync(join(probeDirectory, character), '')
        const names = readdirSync(probeDirectory)
        return names.length === 1 && names[0] === character
    } catch {
        return false
    } finally {
        rmSync(probeDirectory, { recursive: true, force: true })
    }
}

const SQLITE_DB_PATH_REFUSAL = 'Server starting failed: SQLITE_DB_PATH cannot be empty or made only of whitespace.'
// Any message that gives the cause the system gives: a non-empty cause after the prefix.
const STARTUP_FAILURE = /^Server starting failed: \S/m
// A stack trace of an uncaught error: the refusal is a message, not a crash.
const STACK_TRACE = /\n\s+at /
// The hub's own failure message, whatever its cause.
const STARTUP_FAILURE_MARK = /Server starting failed/
// An error nobody handled: an uncaught or unhandled exception, an error line, or a stack frame.
const UNHANDLED_ERROR = /uncaught|unhandled|\bError\b|^\s+at /im

// Node and the tsx loader may warn on the error output, whatever the version of Node (for instance DEP0205 on Node 26):
// a warning is not an error of the hub. Only the lines of those warnings are dropped, never a line of the hub.
function withoutNodeWarnings(errors: string): string {
    return errors
        .split('\n')
        .filter(line => !/^\(node:\d+\) .*Warning: /.test(line) && !/^\(Use `node --trace-/.test(line))
        .join('\n')
}

describe('hub startup: SQLITE_DB_PATH', () => {
    it.each(BLANK_PATHS)('US-001/CA-10 refuses to start when SQLITE_DB_PATH is %s: exit code 1, the message on the error output, no file created', async (_name, blankPath) => {
        const port = await freePort()
        const hub = startHub(String(port), withRequestedPortsRecorded({ SQLITE_DB_PATH: blankPath }))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(hub.errors()).toContain(SQLITE_DB_PATH_REFUSAL)
        expect(requestedPorts()).toEqual([])
        expect(filesOfWorkDirectory()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it.each(NOT_BLANK_CHARACTERS)('US-001/CA-10 does not refuse %s alone: the hub listens and a file named by this one character is created', async (_name, character) => {
        const { hub } = await startHubOnFreePort({ SQLITE_DB_PATH: character })

        expect(hub.errors()).not.toContain('SQLITE_DB_PATH')
        expect(filesOfWorkDirectory()).toEqual([character])
    }, TEST_TIMEOUT_MS)

    for (const [name, character] of BEYOND_U3100_CHARACTERS) {
        it.skipIf(!filesystemKeepsTheName(character))('US-001/CA-10 does not refuse ' + name + ' alone, beyond U+3100: the hub listens and announces its start, and a file named by this one character is created (skipped when the file system cannot hold this name)', async () => {
            const { hub, port } = await startHubOnFreePort({ SQLITE_DB_PATH: character })
            await waitForStartupAnnouncement(hub, port)
    
            expect(hub.errors()).not.toContain('SQLITE_DB_PATH')
            expect(filesOfWorkDirectory()).toEqual([character])
        }, TEST_TIMEOUT_MS)
    }

    it('US-001/CA-10 does not repeat the blank value in the message', async () => {
        const hub = startHub(String(await freePort()), withRequestedPortsRecorded({ SQLITE_DB_PATH: '\t\t\t' }))

        await exitOf(hub)

        expect(hub.errors()).not.toContain('\t')
        expect(requestedPorts()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-10 reports the JWT error first when SQLITE_DB_PATH is blank too', async () => {
        const hub = startHub(String(await freePort()), withRequestedPortsRecorded({ SQLITE_DB_PATH: ' ', JWT_SECRET: 'short' }))

        const exit = await exitOf(hub)

        expect(exit.code).toBe(1)
        expect(hub.errors()).toContain('JWT_SECRET')
        expect(hub.errors()).not.toContain('SQLITE_DB_PATH')
        expect(requestedPorts()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-10 reports the PORT error first when SQLITE_DB_PATH is blank too', async () => {
        const hub = startHub('abc', withRequestedPortsRecorded({ SQLITE_DB_PATH: ' ' }))

        const exit = await exitOf(hub)

        expect(exit.code).toBe(1)
        expect(hub.errors()).toContain('PORT')
        expect(hub.errors()).not.toContain('SQLITE_DB_PATH')
        expect(requestedPorts()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-10 refuses to start when the .env file has an empty SQLITE_DB_PATH and the environment has none: exit code 1, the message on the error output, no file created', async () => {
        const port = await freePort()
        writeFileSync(join(workDirectory, '.env'), 'SQLITE_DB_PATH=\n')
        const hub = startHub(String(port), withRequestedPortsRecorded({ SQLITE_DB_PATH: undefined }))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(hub.errors()).toContain(SQLITE_DB_PATH_REFUSAL)
        expect(requestedPorts()).toEqual([])
        expect(filesOfWorkDirectory()).toEqual(['.env'])
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-10 does not read the empty SQLITE_DB_PATH of the .env file when the real environment has a valid path: the database is created at the real path', async () => {
        writeFileSync(join(workDirectory, '.env'), 'SQLITE_DB_PATH=\n')
        const { hub, port } = await startHubOnFreePort({ SQLITE_DB_PATH: join(workDirectory, 'real.db') })
        await waitForStartupAnnouncement(hub, port)

        expect(filesOfWorkDirectory().sort()).toEqual(['.env', 'real.db'])
        expect(withoutNodeWarnings(hub.errors())).not.toMatch(STARTUP_FAILURE_MARK)
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-10 does not refuse :memory:, bordered or not: the hub listens and no file is created', async () => {
        await startHubOnFreePort({ SQLITE_DB_PATH: ' :memory: ' })

        expect(filesOfWorkDirectory()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-10 uses the path without the whitespace around it', async () => {
        await startHubOnFreePort({ SQLITE_DB_PATH: '\t\u3000' + join(workDirectory, 'bordered.db') + '\uFEFF \r\n' })

        expect(filesOfWorkDirectory()).toEqual(['bordered.db'])
    }, TEST_TIMEOUT_MS)
})

// How a .env file writes SQLITE_DB_PATH (US-001 CA-10, "Origine de la valeur", decision #71). The rule of the hub bears on the value
// the process receives; the .env file is read by the `dotenv` library (17.4.0), and what these tests observe on the real process
// (unquoted values trimmed, quoted values kept, " #" starting a comment) is what that library does, not something the specification
// prescribes. A change of behaviour of a new `dotenv` version would show up here and must be observed again, not silently followed.
// The real environment has no SQLITE_DB_PATH, so the .env file alone writes it. The working directory is the temporary one:
// a relative path of the .env file names a file of this directory.
describe('hub startup: SQLITE_DB_PATH written in a .env file', () => {
    // A hub that refuses to start never listens: a taken port cannot be told from the refusal, so it is not started again.
    async function startRefusedWithEnvFile(content: string): Promise<Hub> {
        const port = await freePort()
        writeFileSync(join(workDirectory, '.env'), content)
        return startHub(String(port), withRequestedPortsRecorded({ SQLITE_DB_PATH: undefined }))
    }

    // The .env file is written once: a start again on another port reads the same file.
    function startListeningWithEnvFile(content: string): Promise<{ hub: Hub, port: number }> {
        writeFileSync(join(workDirectory, '.env'), content)
        return startHubOnFreePort({ SQLITE_DB_PATH: undefined })
    }

    async function expectRefusedAsBlank(hub: Hub): Promise<void> {
        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(hub.errors()).toContain(SQLITE_DB_PATH_REFUSAL)
        // The message is the refusal itself: the line carries no other text, so no value is repeated in it.
        expect(hub.errors().split(/\r?\n/).filter(line => line.startsWith('Server starting failed'))).toEqual([SQLITE_DB_PATH_REFUSAL])
        expect(requestedPorts()).toEqual([])
        expect(filesOfWorkDirectory()).toEqual(['.env'])
    }

    // `file` is the only file the hub creates next to the .env file; null when it creates none.
    async function expectStarted(hub: Hub, port: number, file: string | null): Promise<void> {
        await waitForStartupAnnouncement(hub, port)

        expect(withoutNodeWarnings(hub.errors())).not.toMatch(STARTUP_FAILURE_MARK)
        expect(filesOfWorkDirectory().sort()).toEqual(file === null ? ['.env'] : ['.env', file].sort())
    }

    it.each([
        ['spaces', '   '],
        ['tabulations', '\t\t'],
        ['U+3000', '　　']
    ] as const)('US-001/CA-10 refuses an unquoted SQLITE_DB_PATH made only of %s, read empty: exit code 1, the message on the error output without the value, no file created', async (_name, blank) => {
        const hub = await startRefusedWithEnvFile('SQLITE_DB_PATH=' + blank + '\n')

        await expectRefusedAsBlank(hub)
    }, TEST_TIMEOUT_MS)

    it.each([
        ['keeps the blanks inside an unquoted value: the file is named with them', 'SQLITE_DB_PATH=my data.db', 'my data.db'],
        ['starts a comment at an unquoted " #": the value stops before it', 'SQLITE_DB_PATH=real.db # note', 'real.db'],
        ['keeps the blanks of a quoted value, then reads it without the blanks around it', 'SQLITE_DB_PATH="  padded.db  "', 'padded.db'],
        ['reads a quoted " :memory: " as :memory:: no file is created', 'SQLITE_DB_PATH=" :memory: "', null],
        ['accepts an unquoted :memory:: no file is created', 'SQLITE_DB_PATH=:memory:', null],
        ['accepts an unquoted U+200B alone: the file is named by this one character', 'SQLITE_DB_PATH=​', '​']
    ] as const)('US-001/CA-10 %s', async (_name, line, file) => {
        const { hub, port } = await startListeningWithEnvFile(line + '\n')

        await expectStarted(hub, port, file)
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-10 refuses a quoted SQLITE_DB_PATH made only of spaces: exit code 1, the message on the error output without the value, no file created', async () => {
        const hub = await startRefusedWithEnvFile('SQLITE_DB_PATH="   "\n')

        await expectRefusedAsBlank(hub)
    }, TEST_TIMEOUT_MS)
})

const ENV_FILE_VALID_SECRET = 'e'.repeat(32)

describe('hub startup: JWT_SECRET', () => {
    // 31 characters: one short of the rule, and a value no other message of the hub may repeat.
    const TOO_SHORT_SECRET = 'k'.repeat(31)

    it.each([
        ['absent', undefined],
        ['empty', ''],
        ['31 characters long', TOO_SHORT_SECRET]
    ] as const)('US-001/CA-1 refuses to start when JWT_SECRET is %s: exit code 1, the message naming JWT_SECRET and its rule on the error output, no database opened, nothing listens', async (_name, secret) => {
        const port = await freePort()
        const hub = startHub(String(port), withRequestedPortsRecorded({ JWT_SECRET: secret }))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(hub.errors()).toMatch(/^Server starting failed: JWT_SECRET /m)
        expect(hub.errors()).toContain('32')
        expect(hub.errors()).not.toContain(TOO_SHORT_SECRET)
        expect(hub.standardOutput()).toBe('')
        expect(requestedPorts()).toEqual([])
        expect(filesOfWorkDirectory()).toEqual([])
    }, TEST_TIMEOUT_MS)

    // The .env file is read at startup and the real environment prevails over it (CONVENTIONS-TECHNIQUES, US-003 CA-19).
    // Two distinct values: the one of the .env file, valid or not, must never be mistaken for the one of the real environment.

    it('US-001/CA-1 reads JWT_SECRET from a .env file in the working directory when the real environment has none: the hub listens and announces its startup', async () => {
        writeFileSync(join(workDirectory, '.env'), 'JWT_SECRET=' + ENV_FILE_VALID_SECRET + '\n')
        const { hub, port } = await startHubOnFreePort({ JWT_SECRET: undefined })
        await waitForStartupAnnouncement(hub, port)

        expect(withoutNodeWarnings(hub.errors())).not.toMatch(STARTUP_FAILURE_MARK)
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-1 does not read the too short JWT_SECRET of the .env file when the real environment has a valid one: the hub listens and announces its startup', async () => {
        writeFileSync(join(workDirectory, '.env'), 'JWT_SECRET=' + TOO_SHORT_SECRET + '\n')
        const { hub, port } = await startHubOnFreePort()
        await waitForStartupAnnouncement(hub, port)

        expect(withoutNodeWarnings(hub.errors())).not.toMatch(STARTUP_FAILURE_MARK)
    }, TEST_TIMEOUT_MS)

    it.each([
        ['a valid one in the .env file and a too short one in the real environment', ENV_FILE_VALID_SECRET, TOO_SHORT_SECRET],
        ['a too short one in the .env file and none in the real environment', TOO_SHORT_SECRET, undefined]
    ] as const)('US-001/CA-1 refuses to start with %s: exit code 1, the message naming JWT_SECRET and its rule without any secret, no database opened, nothing listens', async (_name, envFileSecret, realSecret) => {
        const port = await freePort()
        writeFileSync(join(workDirectory, '.env'), 'JWT_SECRET=' + envFileSecret + '\n')
        const hub = startHub(String(port), withRequestedPortsRecorded({ JWT_SECRET: realSecret }))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(hub.errors()).toMatch(/^Server starting failed: JWT_SECRET /m)
        expect(hub.errors()).toContain('32')
        expect(hub.errors()).not.toContain(TOO_SHORT_SECRET)
        expect(hub.errors()).not.toContain(ENV_FILE_VALID_SECRET)
        expect(hub.standardOutput()).toBe('')
        expect(requestedPorts()).toEqual([])
        expect(filesOfWorkDirectory()).toEqual(['.env'])
    }, TEST_TIMEOUT_MS)
})

// US-003/CA-20 on the real process. The failure goes on the error output behind the prefix of US-001 CA-7 (decision #50). The wording after
// the prefix is not normative (decision #53): the tests fix the prefix, the name of the variable and the words that carry the rule
// (an integer, strictly positive, in seconds), never the sentence. The 20 digits are the probe of DEBTS.md: no ceiling (decision #42).
describe('hub startup: JWT_EXPIRATION', () => {
    it.each(['abc', '3600s', '1.5', '1e3', '0', '-5', ' 3600'])('US-003/CA-20 refuses to start when JWT_EXPIRATION is %j: exit code 1, the message naming JWT_EXPIRATION and its rule on the error output, nothing listens', async (expiration) => {
        const port = await freePort()
        const hub = startHub(String(port), withRequestedPortsRecorded({ JWT_EXPIRATION: expiration }))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(hub.errors()).toMatch(/^Server starting failed: .*JWT_EXPIRATION/m)
        expect(hub.errors()).toMatch(/integer/i)
        expect(hub.errors()).toMatch(/positive/i)
        expect(hub.errors()).toMatch(/seconds/i)
        expect(hub.standardOutput()).not.toContain('JWT_EXPIRATION')
        expect(requestedPorts()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it.each([
        ['absent', undefined],
        ['empty', ''],
        ['a 20-digit integer, with no ceiling', '9'.repeat(20)]
    ] as const)('US-003/CA-20 starts and listens when JWT_EXPIRATION is %s', async (_name, expiration) => {
        const { hub } = await startHubOnFreePort({ JWT_EXPIRATION: expiration })

        expect(hub.errors()).not.toContain('JWT_EXPIRATION')
    }, TEST_TIMEOUT_MS)
})

// US-003/CA-21 and decision #94 on the real process. The rule is proved by read-max-requests-per-minute.test.ts; here we prove that index.ts applies it, and in the
// order of the decision (JWT_*, PORT, MAX_REQUESTS_PER_MINUTE, then the database). An empty value written in a .env file is covered at the end of the block
// (the value is the one `dotenv` produces, as for PORT: the quotes, blanks and ` #` of a .env are not covered for this variable, the CDC is silent).
// Every refusal leaves the working directory empty: no database file was created, so the check came before the opening of the database.
const MAX_REQUESTS_PER_MINUTE_REFUSAL = 'Server starting failed: MAX_REQUESTS_PER_MINUTE must be an integer between 1 and 2147483647, written with digits only.'

describe('hub startup: MAX_REQUESTS_PER_MINUTE', () => {
    it.each(['', 'abc', '8080abc', '1.5', '1e3', '0', '-1', '+5', ' 5', '5 ', '  \t', '2147483648'])('US-003/CA-21 refuses to start when MAX_REQUESTS_PER_MINUTE is %j: exit code 1, the message on the error output, nothing listens, no database created', async (invalid) => {
        const port = await freePort()
        const hub = startHub(String(port), withRequestedPortsRecorded({ MAX_REQUESTS_PER_MINUTE: invalid }))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(hub.errors()).toContain(MAX_REQUESTS_PER_MINUTE_REFUSAL)
        expect(hub.errors().match(/Server starting failed:/g)).toHaveLength(1)
        expect(hub.standardOutput()).not.toContain('MAX_REQUESTS_PER_MINUTE')
        expect(requestedPorts()).toEqual([])
        expect(filesOfWorkDirectory()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it.each(['abc', '8080abc', '1.5', '1e3', '-1', '+5', '2147483648'])('US-003/CA-21 does not repeat the invalid MAX_REQUESTS_PER_MINUTE %j in the console', async (invalid) => {
        const hub = startHub(String(await freePort()), withRequestedPortsRecorded({ MAX_REQUESTS_PER_MINUTE: invalid }))

        await exitOf(hub)

        expect(hub.console()).not.toContain(invalid)
        expect(requestedPorts()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it.each([
        ['absent', undefined],
        ['the lowest ceiling, 1', '1'],
        ['written with leading zeros', '0100'],
        ['the highest ceiling, 2147483647', '2147483647']
    ] as const)('US-003/CA-21 starts and listens when MAX_REQUESTS_PER_MINUTE is %s', async (_name, valid) => {
        const { hub } = await startHubOnFreePort({ MAX_REQUESTS_PER_MINUTE: valid })

        expect(hub.errors()).not.toContain('MAX_REQUESTS_PER_MINUTE')
    }, TEST_TIMEOUT_MS)

    it.each([
        ['JWT_SECRET', { JWT_SECRET: 'short' }],
        ['JWT_EXPIRATION', { JWT_EXPIRATION: 'abc' }]
    ] as const)('US-003/CA-21 reports only the %s error, with exit code 1, when MAX_REQUESTS_PER_MINUTE is invalid too', async (variable, overrides) => {
        const hub = startHub(String(await freePort()), withRequestedPortsRecorded({ ...overrides, MAX_REQUESTS_PER_MINUTE: 'abc' }))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(hub.errors()).toContain(variable)
        expect(hub.errors()).not.toContain('MAX_REQUESTS_PER_MINUTE')
        expect(hub.errors().match(/Server starting failed:/g)).toHaveLength(1)
        expect(requestedPorts()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it('US-003/CA-21 reports only the PORT error, with exit code 1, when MAX_REQUESTS_PER_MINUTE is invalid too', async () => {
        const hub = startHub('abc', withRequestedPortsRecorded({ MAX_REQUESTS_PER_MINUTE: 'abc' }))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(hub.errors()).toMatch(/^Server starting failed: PORT /m)
        expect(hub.errors()).not.toContain('MAX_REQUESTS_PER_MINUTE')
        expect(hub.errors().match(/Server starting failed:/g)).toHaveLength(1)
        expect(requestedPorts()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it.each([
        ['empty', ''],
        ['a directory that does not exist', join('no-such-directory', 'hub.db')]
    ] as const)('US-003/CA-21 reports only the MAX_REQUESTS_PER_MINUTE error, with exit code 1, when SQLITE_DB_PATH is %s too', async (_name, databasePath) => {
        const hub = startHub(String(await freePort()), withRequestedPortsRecorded({ MAX_REQUESTS_PER_MINUTE: 'abc', SQLITE_DB_PATH: databasePath }))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(hub.errors()).toContain(MAX_REQUESTS_PER_MINUTE_REFUSAL)
        expect(hub.errors()).not.toContain('SQLITE_DB_PATH')
        expect(hub.errors().match(/Server starting failed:/g)).toHaveLength(1)
        expect(requestedPorts()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it('US-003/CA-21 refuses to start when the .env file has an empty MAX_REQUESTS_PER_MINUTE and the environment has none: exit code 1, the message on the error output, nothing listens, no database created', async () => {
        writeFileSync(join(workDirectory, '.env'), 'MAX_REQUESTS_PER_MINUTE=\n')
        const port = await freePort()
        const hub = startHub(String(port), withRequestedPortsRecorded({ MAX_REQUESTS_PER_MINUTE: undefined }))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(hub.errors()).toContain(MAX_REQUESTS_PER_MINUTE_REFUSAL)
        expect(hub.errors().match(/Server starting failed:/g)).toHaveLength(1)
        expect(hub.standardOutput()).not.toContain('MAX_REQUESTS_PER_MINUTE')
        expect(requestedPorts()).toEqual([])
        expect(filesOfWorkDirectory()).toEqual(['.env'])
    }, TEST_TIMEOUT_MS)

    it('US-003/CA-21 does not read the empty MAX_REQUESTS_PER_MINUTE of the .env file when the real environment has a valid one', async () => {
        writeFileSync(join(workDirectory, '.env'), 'MAX_REQUESTS_PER_MINUTE=\n')
        const { hub } = await startHubOnFreePort({ MAX_REQUESTS_PER_MINUTE: '5' })

        expect(hub.errors()).not.toContain('MAX_REQUESTS_PER_MINUTE')
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-10 still reports SQLITE_DB_PATH when MAX_REQUESTS_PER_MINUTE is valid', async () => {
        const hub = startHub(String(await freePort()), withRequestedPortsRecorded({ MAX_REQUESTS_PER_MINUTE: '5', SQLITE_DB_PATH: '' }))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(hub.errors()).toContain(SQLITE_DB_PATH_REFUSAL)
        expect(hub.errors()).not.toContain('MAX_REQUESTS_PER_MINUTE')
        expect(requestedPorts()).toEqual([])
    }, TEST_TIMEOUT_MS)
})

// US-001/CA-1, US-003/CA-19 and decision #76 on the real process: `.env.example` copied to `.env` without any edit is refused by the hub,
// because JWT_SECRET has no value. The wording after the prefix is not normative (US-003 CA-19 gives an example): the tests fix the prefix,
// the name of the variable, the exit code, the empty standard output and that nothing listens. env-example.test.ts proves the content of the
// model; the test is here because it needs the helpers of the real process (the environment is explicit: no JWT_* or SEED_* variable comes from
// the machine, the model alone writes them). The control run only gives JWT_SECRET a valid value in the copy and is accepted: it proves that the
// .env file is read (any other failure would give the same exit code), and that the empty JWT_SECRET alone made the difference.
describe('hub startup: an unedited copy of .env.example', () => {
    const MODEL = readFileSync(resolve(__dirname, '../.env.example'), 'utf8')

    it('US-001/CA-1 is refused: exit code 1, the prefix and JWT_SECRET on the error output, nothing on the standard output, nothing listens', async () => {
        const port = await freePort()
        writeFileSync(join(workDirectory, '.env'), MODEL)
        const hub = startHub(String(port), withRequestedPortsRecorded({ JWT_SECRET: undefined }))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(hub.errors()).toMatch(/^Server starting failed: /m)
        expect(hub.errors()).toContain('JWT_SECRET')
        expect(hub.standardOutput()).toBe('')
        expect(requestedPorts()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-1 starts once JWT_SECRET has a valid value in the copy: the hub listens and announces its startup', async () => {
        writeFileSync(join(workDirectory, '.env'), MODEL.replace(/^JWT_SECRET=.*$/m, 'JWT_SECRET=' + ENV_FILE_VALID_SECRET))
        const { hub, port } = await startHubOnFreePort({ JWT_SECRET: undefined })
        await waitForStartupAnnouncement(hub, port)

        expect(withoutNodeWarnings(hub.errors())).not.toMatch(STARTUP_FAILURE_MARK)
    }, TEST_TIMEOUT_MS)
})

describe('hub startup: unusable database', () => {
    const TEXT = 'this is a text file, not a SQLite database'

    // 200 bytes of arbitrary binary content, reproducible: a PRNG (mulberry32) with a constant seed, never crypto.randomBytes (an unstable test).
    function randomBytes(length: number): Buffer {
        let state = 0x5EED
        const bytes = Buffer.alloc(length)
        for (let i = 0; i < length; i++) {
            state = (state + 0x6D2B79F5) | 0
            let t = Math.imul(state ^ (state >>> 15), 1 | state)
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
            bytes[i] = ((t ^ (t >>> 14)) >>> 0) & 0xFF
        }
        return bytes
    }
    const RANDOM_BYTES = randomBytes(200)

    function unusableDatabase(kind: 'missing directory' | 'directory' | 'text file' | '200 random bytes'): string {
        if (kind === 'missing directory') return join(workDirectory, 'missing-directory', 'hub.db')
        if (kind === 'directory') {
            const directory = join(workDirectory, 'a-directory')
            mkdirSync(directory)
            return directory
        }
        if (kind === '200 random bytes') {
            const binaryFile = join(workDirectory, 'random.db')
            writeFileSync(binaryFile, RANDOM_BYTES)
            return binaryFile
        }
        const textFile = join(workDirectory, 'notes.db')
        writeFileSync(textFile, TEXT)
        return textFile
    }

    it('US-001/CA-9 uses 200 random bytes that are neither all zero nor the header of a SQLite database', () => {
        expect(RANDOM_BYTES).toHaveLength(200)
        expect(RANDOM_BYTES.some(byte => byte !== 0)).toBe(true)
        expect(RANDOM_BYTES.subarray(0, 16).equals(Buffer.from('SQLite format 3\0', 'latin1'))).toBe(false)
        expect(RANDOM_BYTES.includes(0)).toBe(true)
        expect(RANDOM_BYTES.some(byte => byte < 0x20 && ![0x09, 0x0A, 0x0D].includes(byte))).toBe(true)
    })

    it.each(['missing directory', 'directory', 'text file', '200 random bytes'] as const)('US-001/CA-9 refuses to start on a %s: exit code 1, the cause on the error output, nothing listens', async (kind) => {
        const port = await freePort()
        const hub = startHub(String(port), withRequestedPortsRecorded({ SQLITE_DB_PATH: unusableDatabase(kind) }))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(requestedPorts()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-9 leaves a file that is not a SQLite database untouched', async () => {
        const textFile = unusableDatabase('text file')
        const hub = startHub(String(await freePort()), withRequestedPortsRecorded({ SQLITE_DB_PATH: textFile }))

        await exitOf(hub)

        expect(readFileSync(textFile, 'utf8')).toBe(TEXT)
        expect(requestedPorts()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-9 leaves a file of 200 random bytes untouched, byte for byte', async () => {
        const binaryFile = unusableDatabase('200 random bytes')
        const hub = startHub(String(await freePort()), withRequestedPortsRecorded({ SQLITE_DB_PATH: binaryFile }))

        await exitOf(hub)

        expect(readFileSync(binaryFile).equals(RANDOM_BYTES)).toBe(true)
        expect(filesOfWorkDirectory()).toEqual(['random.db'])
        expect(requestedPorts()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-9 reports the PORT error first when the file of 200 random bytes cannot be used either', async () => {
        const hub = startHub('abc', withRequestedPortsRecorded({ SQLITE_DB_PATH: unusableDatabase('200 random bytes') }))

        await exitOf(hub)

        expect(hub.errors()).toContain('PORT')
        expect(hub.errors()).not.toContain('database')
        expect(requestedPorts()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-9 reports the PORT error first when the database cannot be used either', async () => {
        const hub = startHub('abc', withRequestedPortsRecorded({ SQLITE_DB_PATH: join(workDirectory, 'missing-directory', 'hub.db') }))

        await exitOf(hub)

        expect(hub.errors()).toContain('PORT')
        expect(hub.errors()).not.toContain('database')
        expect(requestedPorts()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it.each([
        ['absent', undefined],
        ['empty', ''],
        ['31 characters long', 'k'.repeat(31)]
    ] as const)('US-001/CA-9 reports only the JWT_SECRET error, before the database, when JWT_SECRET is %s and the file of the database is a text file', async (_name, secret) => {
        const textFile = unusableDatabase('text file')
        const hub = startHub(String(await freePort()), withRequestedPortsRecorded({ SQLITE_DB_PATH: textFile, JWT_SECRET: secret }))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(hub.errors()).toMatch(/^Server starting failed: JWT_SECRET /m)
        expect(hub.errors()).not.toContain('database')
        expect(hub.errors().match(/Server starting failed:/g)).toHaveLength(1)
        expect(requestedPorts()).toEqual([])
        expect(readFileSync(textFile, 'utf8')).toBe(TEXT)
        expect(filesOfWorkDirectory()).toEqual(['notes.db'])
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-9 still starts on a database file that does not exist yet, in an existing directory', async () => {
        await startHubOnFreePort({ SQLITE_DB_PATH: join(workDirectory, 'new.db') })

        expect(filesOfWorkDirectory()).toEqual(['new.db'])
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-9 still starts on an existing database file of zero bytes', async () => {
        const emptyFile = join(workDirectory, 'empty.db')
        writeFileSync(emptyFile, '')
        await startHubOnFreePort({ SQLITE_DB_PATH: emptyFile })
    }, TEST_TIMEOUT_MS)

    // US-001 CA-9, decision #58: the file is treated as a new database, so the tables are created in it. Born green: the behaviour
    // existed before this test (until now only the CA-8 test above saw the tables of such a file). The hub is stopped
    // before the file is read, so that the tables seen are those the startup left on disk.
    it('US-001/CA-9 creates the tables of the hub, those of the quizzes, of the games and of the jingles included, in an existing database file of zero bytes and then listens', async () => {
        const emptyFile = join(workDirectory, 'empty.db')
        writeFileSync(emptyFile, '')
        const { hub, port } = await startHubOnFreePort({ SQLITE_DB_PATH: emptyFile })
        await waitForStartupAnnouncement(hub, port)
        killProcessTree(hub)
        await hub.exited

        expect(Object.keys(rowCounts(emptyFile)).sort()).toEqual(['T_GAME_ANSWER_GAA', 'T_GAME_GAM', 'T_GAME_PARTICIPANT_GPA', 'T_QUESTION_QST', 'T_QUIZ_QUESTION_QQN', 'T_QUIZ_QUZ', 'T_SOUND_SND', 'T_THEME_THM', 'T_USER_USR'])
        expect(hub.errors()).not.toMatch(STARTUP_FAILURE)
    }, TEST_TIMEOUT_MS)
})

// The privileged port of the CA-8 test: the probe must see this very process refused on it (EACCES), not allowed, not occupied.
const PRIVILEGED_PORT = 80

function privilegedPortSkipReason(): string | undefined {
    if (process.platform === 'win32') return 'Windows: no privileged ports'
    const script = `
        const net = require('node:net')
        const port = ${PRIVILEGED_PORT}
        const socket = net.connect({ host: '127.0.0.1', port })
        socket.once('connect', () => { console.log('occupied'); process.exit(0) })
        socket.once('error', () => {
            const server = net.createServer()
            server.once('error', error => { console.log(error.code); process.exit(0) })
            server.listen(port, '0.0.0.0', () => { console.log('allowed'); process.exit(0) })
        })`
    const probe = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 10_000 })
    const result = probe.stdout.trim()
    if (result === 'EACCES') return undefined
    if (result === 'allowed') return 'port ' + PRIVILEGED_PORT + ' can be opened by this account (root, or no privileged ports): no refusal to observe'
    if (result === 'occupied') return 'port ' + PRIVILEGED_PORT + ' is already occupied on this machine'
    return 'port ' + PRIVILEGED_PORT + ' gives ' + (result || 'no answer') + ' instead of EACCES'
}

const PRIVILEGED_PORT_SKIP = privilegedPortSkipReason()
const FILE_PERMISSIONS_SKIP = filePermissionsSkipReason()
if (PRIVILEGED_PORT_SKIP !== undefined) console.warn('[index.test] SKIPPED the EACCES test: ' + PRIVILEGED_PORT_SKIP)
if (FILE_PERMISSIONS_SKIP !== undefined) console.warn('[index.test] SKIPPED the file permission tests: ' + FILE_PERMISSIONS_SKIP)
const SKIPPED_EACCES = ' (skipped when the port ' + PRIVILEGED_PORT + ' cannot be refused to this account: root, Windows, occupied)'
const SKIPPED_PERMISSIONS = ' (skipped as root, on Windows, or where file permissions have no effect)'

// The hub makes its own database: run once, as `npm start` does, then stopped. The file then holds the three tables of the hub.
async function createHubDatabase(databasePath: string): Promise<void> {
    const { hub, port } = await startHubOnFreePort({ SQLITE_DB_PATH: databasePath })
    await waitForStartupAnnouncement(hub, port)
    killProcessTree(hub)
    await hub.exited
}

function expectRefusedWithoutListening(hub: Hub, exit: Exit): void {
    expect(exit).toEqual({ code: 1, signal: null })
    expect(hub.errors()).toMatch(STARTUP_FAILURE)
    expect(hub.errors()).not.toMatch(STACK_TRACE)
    expect(hub.console()).not.toContain('Server started')
    expect(hub.console()).not.toContain('Listening on')
}

describe('hub startup: listen refused by the system', () => {
    it.skipIf(PRIVILEGED_PORT_SKIP !== undefined)('US-001/CA-8 refuses to start when it has no right to listen on the privileged port ' + PRIVILEGED_PORT + ': exit code 1, listen EACCES on the error output, nothing on the standard output' + SKIPPED_EACCES, async () => {
        // Its discovery port is not privileged: the refusal must come from listen.
        const hub = startHub(String(PRIVILEGED_PORT), { DISCOVERY_PORT: String(await freeUdpPort()) })

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(hub.errors()).toMatch(/^Server starting failed: listen EACCES/m)
        expect(hub.standardOutput()).toBe('')
        expect(await canConnect(PRIVILEGED_PORT)).toBe(false)
    }, TEST_TIMEOUT_MS)
})

describe('hub startup: database file permissions', () => {
    const lockedDirectory = () => {
        const directory = join(workDirectory, 'locked-directory')
        mkdirSync(directory)
        return directory
    }

    it.skipIf(FILE_PERMISSIONS_SKIP !== undefined)('US-001/CA-9 refuses to start on an existing database that cannot be accessed (chmod 000): exit code 1, the cause on the error output, nothing listens, file unchanged' + SKIPPED_PERMISSIONS, async () => {
        const databasePath = join(workDirectory, 'hub.db')
        await createHubDatabase(databasePath)
        const before = readFileSync(databasePath)
        chmodSync(databasePath, 0o000)
        const port = await freePort()
        const hub = startHub(String(port), withRequestedPortsRecorded({ SQLITE_DB_PATH: databasePath }))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(requestedPorts()).toEqual([])
        chmodSync(databasePath, 0o644)
        expect(readFileSync(databasePath).equals(before)).toBe(true)
    }, TEST_TIMEOUT_MS)

    it.skipIf(FILE_PERMISSIONS_SKIP !== undefined)('US-001/CA-9 refuses to start on a read-only file of zero bytes, which would need its tables: exit code 1, the cause on the error output, nothing listens, file still empty' + SKIPPED_PERMISSIONS, async () => {
        const databasePath = join(workDirectory, 'empty.db')
        writeFileSync(databasePath, '')
        chmodSync(databasePath, 0o444)
        const port = await freePort()
        const hub = startHub(String(port), withRequestedPortsRecorded({ SQLITE_DB_PATH: databasePath }))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(requestedPorts()).toEqual([])
        expect(statSync(databasePath).size).toBe(0)
    }, TEST_TIMEOUT_MS)

    it.skipIf(FILE_PERMISSIONS_SKIP !== undefined)('US-001/CA-9 refuses to start on an absent file in a read-only directory: exit code 1, the cause on the error output, nothing listens, no file created' + SKIPPED_PERMISSIONS, async () => {
        const directory = lockedDirectory()
        chmodSync(directory, 0o555)
        const port = await freePort()
        const hub = startHub(String(port), withRequestedPortsRecorded({ SQLITE_DB_PATH: join(directory, 'hub.db') }))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(requestedPorts()).toEqual([])
        expect(readdirSync(directory)).toEqual([])
    }, TEST_TIMEOUT_MS)

    // Decision #69: the database already holds the three tables of the hub, so the opening writes nothing and the hub starts.
    // Made as the hub makes it, then given the eleven accounts by the seed (the write test below needs the admin).
    async function databaseWithTheThreeTables(kind: 'read-only file' | 'read-only directory'): Promise<string> {
        const directory = kind === 'read-only directory' ? lockedDirectory() : workDirectory
        const databasePath = join(directory, 'hub.db')
        await createHubDatabase(databasePath)
        seedAccounts(databasePath)
        if (kind === 'read-only file') chmodSync(databasePath, 0o444)
        else chmodSync(directory, 0o555)
        return databasePath
    }

    it.skipIf(FILE_PERMISSIONS_SKIP !== undefined).each(['read-only file', 'read-only directory'] as const)('US-001/CA-9 does not refuse a database with the three tables of the hub in a %s: it starts, listens and announces, without a startup failure' + SKIPPED_PERMISSIONS, async (kind) => {
        const databasePath = await databaseWithTheThreeTables(kind)
        const { hub, port } = await startHubOnFreePort({ SQLITE_DB_PATH: databasePath })
        await waitForStartupAnnouncement(hub, port)
        await new Promise(done => setTimeout(done, 300))

        expect(hub.child.exitCode).toBeNull()
        const errors = withoutNodeWarnings(hub.errors())
        expect(errors).not.toMatch(STARTUP_FAILURE_MARK)
        expect(errors).not.toMatch(UNHANDLED_ERROR)
    }, TEST_TIMEOUT_MS)

    // Decision #69, point 3 (a finding, not a rule): reads work, a write answers the standard 500 without the technical message.
    it.skipIf(FILE_PERMISSIONS_SKIP !== undefined).each(['read-only file', 'read-only directory'] as const)('US-001/CA-9 answers a write on a %s with the standard 500 and not the SQLite message, after reads that succeed (finding of decision #69)' + SKIPPED_PERMISSIONS, async (kind) => {
        const databasePath = await databaseWithTheThreeTables(kind)
        const { hub, port } = await startHubOnFreePort({ SQLITE_DB_PATH: databasePath })
        const url = (path: string) => 'http://127.0.0.1:' + port + path
        const tokenResponse = await fetch(url('/api/v1/token'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'an-admin-password-1' }) })
        const { token } = await tokenResponse.json() as { token: string }
        const authorization = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }

        const read = await fetch(url('/api/v1/themes'), { headers: authorization })
        const write = await fetch(url('/api/v1/themes'), { method: 'POST', headers: authorization, body: JSON.stringify({ name: 'Musique' }) })

        expect(tokenResponse.status).toBe(200)
        expect(read.status).toBe(200)
        expect(write.status).toBe(500)
        expect(await write.json()).toEqual({ status: 500, error: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred. Please try again later.' })
        expect(hub.child.exitCode).toBeNull()
    }, TEST_TIMEOUT_MS)

    // Decision #69, point 2 and "Moment de l'erreur": a file that must still receive tables is refused. Here only T_USER_USR exists (the seed alone).
    it.skipIf(FILE_PERMISSIONS_SKIP !== undefined).each(['read-only file', 'read-only directory'] as const)('US-001/CA-9 still refuses a %s that has only the table of the seed: exit code 1, the cause on the error output, nothing listens' + SKIPPED_PERMISSIONS, async (kind) => {
        const directory = kind === 'read-only directory' ? lockedDirectory() : workDirectory
        const databasePath = join(directory, 'seed-only.db')
        seedAccounts(databasePath)
        expect(Object.keys(rowCounts(databasePath))).toEqual(['T_USER_USR'])
        if (kind === 'read-only file') chmodSync(databasePath, 0o444)
        else chmodSync(directory, 0o555)
        const port = await freePort()
        const hub = startHub(String(port), withRequestedPortsRecorded({ SQLITE_DB_PATH: databasePath }))

        const exit = await exitOf(hub)

        expectRefusedWithoutListening(hub, exit)
        expect(requestedPorts()).toEqual([])
        expect(Object.keys(rowCounts(databasePath))).toEqual(['T_USER_USR'])
    }, TEST_TIMEOUT_MS)
})

// US-003/CA-4 on the real process: the token that a real `POST /api/v1/token` returns lives `exp - iat` seconds, 3600 by default and
// the value of JWT_EXPIRATION otherwise, read from the real environment or, when it has none, from a .env file of the working directory
// (the real environment prevails, see the JWT_SECRET tests above). An empty JWT_EXPIRATION, in the real environment or on a .env line, is the default (CA-20). The rule on the value is proved by jwt-settings.test.ts and the
// refusal of an invalid one by the JWT_EXPIRATION tests above; here we prove that index.ts wires the setting to the token it emits.
// The payload is read without verifying the signature (CA-2) nor the other claims (CA-3): only `iat` and `exp` matter here.
describe('hub token lifetime (JWT_EXPIRATION)', () => {
    const ADMIN = { username: 'admin', password: 'an-admin-password-1' }

    function jwtPayload(token: string): { iat: number, exp: number } {
        const [, payload] = token.split('.')
        if (token.split('.').length !== 3 || payload === undefined) throw new Error('Not a JWT: ' + token)
        return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { iat: number, exp: number }
    }

    // A real token of a real hub: seeded database, then `POST /api/v1/token` with the admin account of the seed.
    async function tokenLifetime(overrides: Record<string, string | undefined>): Promise<{ lifetime: number, expiresIn: number }> {
        const databasePath = join(workDirectory, 'hub.db')
        seedAccounts(databasePath)
        const { port } = await startHubOnFreePort({ SQLITE_DB_PATH: databasePath, ...overrides })

        const response = await fetch('http://127.0.0.1:' + port + '/api/v1/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ADMIN) })

        expect(response.status).toBe(200)
        const body = await response.json() as { token: string, expires_in: number }
        const { iat, exp } = jwtPayload(body.token)
        return { lifetime: exp - iat, expiresIn: body.expires_in }
    }

    it('US-003/CA-4 gives the token a lifetime of 3600 seconds when JWT_EXPIRATION is absent from the environment and from any .env file', async () => {
        const { lifetime, expiresIn } = await tokenLifetime({ JWT_EXPIRATION: undefined })

        expect(lifetime).toBe(3600)
        expect(expiresIn).toBe(3600)
    }, TEST_TIMEOUT_MS)

    it('US-003/CA-4 gives the token a lifetime of 7200 seconds when JWT_EXPIRATION is 7200 in the real environment', async () => {
        const { lifetime, expiresIn } = await tokenLifetime({ JWT_EXPIRATION: '7200' })

        expect(lifetime).toBe(7200)
        expect(expiresIn).toBe(7200)
    }, TEST_TIMEOUT_MS)

    it('US-003/CA-4 gives the token the lifetime written in the .env file of the working directory when the real environment has no JWT_EXPIRATION', async () => {
        writeFileSync(join(workDirectory, '.env'), 'JWT_EXPIRATION=5400\n')

        const { lifetime, expiresIn } = await tokenLifetime({ JWT_EXPIRATION: undefined })

        expect(lifetime).toBe(5400)
        expect(expiresIn).toBe(5400)
    }, TEST_TIMEOUT_MS)

    // Two distinct valid values: the one of the .env file must never be mistaken for the one of the real environment.
    it('US-003/CA-4 gives the token the lifetime of the real environment when the .env file of the working directory writes another valid JWT_EXPIRATION', async () => {
        writeFileSync(join(workDirectory, '.env'), 'JWT_EXPIRATION=5400\n')

        const { lifetime, expiresIn } = await tokenLifetime({ JWT_EXPIRATION: '7200' })

        expect(lifetime).toBe(7200)
        expect(expiresIn).toBe(7200)
    }, TEST_TIMEOUT_MS)

    // CA-20: "Absente ou vide, la variable vaut 3600". Spec tests (born green, the code already conforms): an empty value is not a written value,
    // so it must not be refused as an invalid duration (the startup tests above only prove that the hub listens) and must give the default.
    it('US-003/CA-20 gives the token a lifetime of 3600 seconds when JWT_EXPIRATION is an empty string in the real environment', async () => {
        const { lifetime, expiresIn } = await tokenLifetime({ JWT_EXPIRATION: '' })

        expect(lifetime).toBe(3600)
        expect(expiresIn).toBe(3600)
    }, TEST_TIMEOUT_MS)

    it('US-003/CA-20 gives the token a lifetime of 3600 seconds when the .env file of the working directory has an empty JWT_EXPIRATION line and the real environment has none', async () => {
        writeFileSync(join(workDirectory, '.env'), 'JWT_EXPIRATION=\n')

        const { lifetime, expiresIn } = await tokenLifetime({ JWT_EXPIRATION: undefined })

        expect(lifetime).toBe(3600)
        expect(expiresIn).toBe(3600)
    }, TEST_TIMEOUT_MS)
})

// A real hub on a seeded database, started with the JWT_EXPIRATION given, once it listens.
async function startSeededHub(expiration: string): Promise<{ hub: Hub, port: number }> {
    const databasePath = join(workDirectory, 'hub.db')
    seedAccounts(databasePath)
    return startHubOnFreePort({ SQLITE_DB_PATH: databasePath, JWT_EXPIRATION: expiration })
}

// The token that a real `POST /api/v1/token` gives the buzzer of the seed.
async function buzzerToken(port: number): Promise<string> {
    const login = await fetch('http://127.0.0.1:' + port + '/api/v1/token', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'quiz_buzzer_01', password: 'a-buzzer-password-1' })
    })
    const { token } = await login.json() as { token: string }
    return token
}

// US-021/CA-1 and CA-2 on the real process (decision #165): a hub started with JWT_EXPIRATION=301 gives a token that has 300 seconds left about one second
// after it is issued, so the real hub warns a real client about one second after its authentication (at once if the authentication is later than that). The test
// runs on real timers and under load: it waits for the warning, whatever the time it takes, and counts on no order of arrival but its own listener's.
describe('hub token expiry warning (US-021)', () => {
    it('US-021/CA-1 and CA-2 sends token_expiring_soon with 300 seconds left to a buzzer authenticated with a token of 301 seconds', async () => {
        const { hub, port } = await startSeededHub('301')
        const token = await buzzerToken(port)
        const socket = new WebSocket('ws://127.0.0.1:' + port + '/ws')
        const warnings: object[] = []
        socket.on('message', data => {
            const message = JSON.parse(rawDataToString(data)) as { type: string }
            if (message.type === 'token_expiring_soon') warnings.push(message)
        })
        socket.once('open', () => socket.send(JSON.stringify({ type: 'auth', token })))
        try {
            await vi.waitFor(() => expect(warnings).toEqual([{ type: 'token_expiring_soon', expires_in: 300 }]), { timeout: 20_000, interval: 50 })
            await vi.waitFor(() => expect(hub.standardOutput()).toContain('WEBSOCKET_TOKEN_EXPIRING_SOON'), { timeout: 20_000, interval: 50 })
        } finally {
            socket.close()
        }
    }, TEST_TIMEOUT_MS)
})

// US-021/CA-5 to CA-7 on the real process (JALON-partie-reelle-fiable.md, tranche 10): a hub started with JWT_EXPIRATION=1 gives a token valid until the end of the
// second that follows its issue at the most, so the real hub closes a real client about one second after its authentication. An authentication that comes after the
// expiry is refused in 4002 without auth_success (US-009): that attempt proves nothing and the client logs in again, a few times at the most. The test runs on real
// timers and under load: it waits for the closing, whatever the time it takes, and counts on no order of arrival but the one of the frames of its own socket.
describe('hub token expiry (US-021)', () => {
    interface Session { messages: { type: string }[], close: { code: number, reason: string } }

    // A real login of the buzzer of the seed, then a real WebSocket that authenticates with its token; resolves with all it received once it is closed.
    async function sessionUntilClosed(port: number): Promise<Session> {
        const token = await buzzerToken(port)
        const socket = new WebSocket('ws://127.0.0.1:' + port + '/ws')
        const messages: { type: string }[] = []
        socket.on('message', data => messages.push(JSON.parse(rawDataToString(data)) as { type: string }))
        socket.once('open', () => socket.send(JSON.stringify({ type: 'auth', token })))
        return await new Promise<Session>((resolve, reject) => {
            socket.once('close', (code, reason) => resolve({ messages, close: { code, reason: reason.toString() } }))
            socket.once('error', reject)
        })
    }

    it('US-021/CA-5 to CA-7 sends token_expired to a buzzer authenticated with a token of 1 second, then closes it in 4002, and logs WEBSOCKET_TOKEN_EXPIRED', async () => {
        const { hub, port } = await startSeededHub('1')

        let session = await sessionUntilClosed(port)
        for (let attempt = 1; attempt < 10 && session.messages[0]?.type !== 'auth_success'; attempt++) {
            session = await sessionUntilClosed(port)
        }

        expect(session.messages[0]).toEqual(expect.objectContaining({ type: 'auth_success' }))
        expect(session.messages.at(-1)).toEqual({ type: 'token_expired' })
        expect(session.close).toEqual({ code: 4002, reason: 'Token expired.' })
        await vi.waitFor(() => expect(hub.standardOutput()).toContain('WEBSOCKET_TOKEN_EXPIRED'), { timeout: WAIT_MS, interval: 50 })
    }, TEST_TIMEOUT_MS)
})

// US-003/CA-1 and CA-2 on the real process: a real `POST /api/v1/token` answers the type of the token ("Bearer") and a token that is
// signed with HS256 and with the JWT_SECRET of the environment of the hub, which no other secret verifies. The secret differs from the
// default of startHub, so that a generator wired to another secret (the default one included) cannot pass. The claims (CA-3) and the
// lifetime (CA-4) are proved elsewhere; the rule of the signature by jwt-generator.test.ts, which does not see how index.ts wires the secret.
describe('hub token (token_type and JWT_SECRET)', () => {
    const ADMIN = { username: 'admin', password: 'an-admin-password-1' }
    const TOKEN_SECRET = 'a-secret-that-signs-the-tokens-0123456789'

    async function realTokenResponse(): Promise<{ token: string, token_type: string }> {
        const databasePath = join(workDirectory, 'hub.db')
        seedAccounts(databasePath)
        const { port } = await startHubOnFreePort({ SQLITE_DB_PATH: databasePath, JWT_SECRET: TOKEN_SECRET })

        const response = await fetch('http://127.0.0.1:' + port + '/api/v1/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ADMIN) })

        expect(response.status).toBe(200)
        return await response.json() as { token: string, token_type: string }
    }

    it('US-003/CA-1 answers token_type "Bearer" to a POST /api/v1/token with the admin account of the seed', async () => {
        const body = await realTokenResponse()

        expect(body.token_type).toBe('Bearer')
    }, TEST_TIMEOUT_MS)

    it('US-003/CA-2 signs the token with HS256 and the JWT_SECRET of the environment of the hub: it verifies with that secret only', async () => {
        const { token } = await realTokenResponse()

        expect(jwt.decode(token, { complete: true })?.header.alg).toBe('HS256')
        expect(() => jwt.verify(token, TOKEN_SECRET, { algorithms: ['HS256'] })).not.toThrow()
        expect(() => jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] })).toThrow('invalid signature')
    }, TEST_TIMEOUT_MS)
})

// Shared by the rate limit blocks of the real process (tokens, questions, themes): the requests of one address under the limit are never
// refused, the next one is refused with the standard 429 and Retry-After 60 (decision #36), body of decision #37.
async function expectRefusedAfter(limit: number, request: () => Promise<Response>): Promise<void> {
    const statusCodes: number[] = []
    for (let i = 0; i < limit; i++) statusCodes.push((await request()).status)
    const refused = await request()

    expect(statusCodes).toHaveLength(limit)
    expect(statusCodes).not.toContain(429)
    expect(refused.status).toBe(429)
    expect(refused.headers.get('retry-after')).toBe('60')
    expect(await refused.json()).toEqual({ status: 429, error: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests. Please retry in 60 seconds.' })
}

// Starts a hub and returns a function that sends one request to a route with a valid admin token, signed with the JWT_SECRET of
// the hub (no login: independent of the seed and of the counter of the tokens). POST and PUT send `{}`: the status under the limit is not asserted.
async function startHubRequestingAsAdmin(overrides: Record<string, string | undefined>, route: { method: string, path: string, hasBody: boolean }): Promise<() => Promise<Response>> {
    const { port, token } = await startHubForAdmin(overrides)
    const headers: Record<string, string> = { Authorization: 'Bearer ' + token }
    if (route.hasBody) headers['Content-Type'] = 'application/json'
    return () => fetch('http://127.0.0.1:' + port + route.path, { method: route.method, headers, body: route.hasBody ? '{}' : undefined })
}

// Starts a hub on a free port and signs a valid admin token with the JWT_SECRET of the hub.
async function startHubForAdmin(overrides: Record<string, string | undefined>): Promise<{ port: number, token: string }> {
    const { port } = await startHubOnFreePort(overrides)
    return { port, token: signedToken(JWT_SECRET, 'admin') }
}

// US-009/CA-26 on the real process (decision #250): index.ts reads MAX_WS_CONNECTIONS_PER_MINUTE with the rules of MAX_REQUESTS_PER_MINUTE, in the order
// JWT_*, PORT, MAX_REQUESTS_PER_MINUTE, MAX_WS_CONNECTIONS_PER_MINUTE, then the database, and gives it to the connection policy of the WebSocket route (15 when it is absent).
// The rule is proved by read-max-ws-connections-per-minute.test.ts and the window by ws-connection-policy.test.ts. Every refusal leaves the working directory empty.
const MAX_WS_CONNECTIONS_PER_MINUTE_REFUSAL = 'Server starting failed: MAX_WS_CONNECTIONS_PER_MINUTE must be an integer between 1 and 2147483647, written with digits only.'

// A hub that leaves with exit code 1 and a single startup error, having listened on nothing; resolves with it for the assertions on the message.
async function refusedHub(overrides: Record<string, string | undefined>, port?: string): Promise<Hub> {
    const hub = startHub(port ?? String(await freePort()), withRequestedPortsRecorded(overrides))
    expectRefusedWithoutListening(hub, await exitOf(hub))
    expect(hub.errors().match(/Server starting failed:/g)).toHaveLength(1)
    expect(requestedPorts()).toEqual([])
    return hub
}

describe('hub startup: MAX_WS_CONNECTIONS_PER_MINUTE', () => {
    it.each(['', 'abc', '1.5', '0', '-1', '  \t', '2147483648'])('US-009/CA-26 refuses to start when MAX_WS_CONNECTIONS_PER_MINUTE is %j: exit code 1, the message on the error output, nothing listens, no database created', async (invalid) => {
        const hub = await refusedHub({ MAX_WS_CONNECTIONS_PER_MINUTE: invalid })

        expect(hub.errors()).toContain(MAX_WS_CONNECTIONS_PER_MINUTE_REFUSAL)
        expect(filesOfWorkDirectory()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it.each([['the lowest ceiling, 1', '1'], ['written with leading zeros', '0015'], ['the highest ceiling, 2147483647', '2147483647']] as const)('US-009/CA-26 starts and listens when MAX_WS_CONNECTIONS_PER_MINUTE is %s', async (_name, valid) => {
        const { hub } = await startHubOnFreePort({ MAX_WS_CONNECTIONS_PER_MINUTE: valid })

        expect(hub.errors()).not.toContain('MAX_WS_CONNECTIONS_PER_MINUTE')
    }, TEST_TIMEOUT_MS)

    it.each([
        ['JWT_SECRET', { JWT_SECRET: 'short' }],
        ['JWT_EXPIRATION', { JWT_EXPIRATION: 'abc' }],
        ['MAX_REQUESTS_PER_MINUTE', { MAX_REQUESTS_PER_MINUTE: 'abc' }]
    ] as const)('US-009/CA-26 reports only the %s error, with exit code 1, when MAX_WS_CONNECTIONS_PER_MINUTE is invalid too', async (variable, overrides) => {
        const hub = await refusedHub({ ...overrides, MAX_WS_CONNECTIONS_PER_MINUTE: 'abc' })

        expect(hub.errors()).toContain(variable)
        expect(hub.errors()).not.toContain('MAX_WS_CONNECTIONS_PER_MINUTE')
    }, TEST_TIMEOUT_MS)

    it('US-009/CA-26 reports only the PORT error, with exit code 1, when MAX_WS_CONNECTIONS_PER_MINUTE is invalid too', async () => {
        const hub = await refusedHub({ MAX_WS_CONNECTIONS_PER_MINUTE: 'abc' }, 'abc')

        expect(hub.errors()).toMatch(/^Server starting failed: PORT /m)
        expect(hub.errors()).not.toContain('MAX_WS_CONNECTIONS_PER_MINUTE')
    }, TEST_TIMEOUT_MS)

    it.each([
        ['empty', ''],
        ['a directory that does not exist', join('no-such-directory', 'hub.db')]
    ] as const)('US-009/CA-26 reports only the MAX_WS_CONNECTIONS_PER_MINUTE error, with exit code 1, when SQLITE_DB_PATH is %s too', async (_name, databasePath) => {
        const hub = await refusedHub({ MAX_WS_CONNECTIONS_PER_MINUTE: 'abc', SQLITE_DB_PATH: databasePath })

        expect(hub.errors()).toContain(MAX_WS_CONNECTIONS_PER_MINUTE_REFUSAL)
        expect(hub.errors()).not.toContain('SQLITE_DB_PATH')
    }, TEST_TIMEOUT_MS)

    it('US-009/CA-26 refuses to start when the .env file has an empty MAX_WS_CONNECTIONS_PER_MINUTE and the environment has none', async () => {
        writeFileSync(join(workDirectory, '.env'), 'MAX_WS_CONNECTIONS_PER_MINUTE=\n')
        const hub = await refusedHub({ MAX_WS_CONNECTIONS_PER_MINUTE: undefined })

        expect(hub.errors()).toContain(MAX_WS_CONNECTIONS_PER_MINUTE_REFUSAL)
        expect(filesOfWorkDirectory()).toEqual(['.env'])
    }, TEST_TIMEOUT_MS)

    it('US-001/CA-10 still reports SQLITE_DB_PATH when MAX_WS_CONNECTIONS_PER_MINUTE is valid', async () => {
        const hub = await refusedHub({ MAX_WS_CONNECTIONS_PER_MINUTE: '5', SQLITE_DB_PATH: '' })

        expect(hub.errors()).toContain(SQLITE_DB_PATH_REFUSAL)
        expect(hub.errors()).not.toContain('MAX_WS_CONNECTIONS_PER_MINUTE')
    }, TEST_TIMEOUT_MS)
})

const DEFAULT_DISCOVERY_PORT = 47000
const DISCOVERY_REQUEST = 'BUZZOLIVE?HUB'
const DISCOVERY_PORT_REFUSAL = 'Server starting failed: DISCOVERY_PORT must be an integer between 1 and 65535.'

interface Answer {
    text: string
    from: number
}

// A buzzer of the test looking for the hub: a UDP socket on every IPv4 interface, which sends datagrams and reads the first answer it gets.
async function buzzerLookingForTheHub(): Promise<{ send: (datagram: string, port: number, host?: string) => void, firstAnswer: Promise<Answer>, close: () => Promise<void> }> {
    const socket = createSocket('udp4')
    const listening = once(socket, 'listening')
    socket.bind({ port: 0 })
    await listening
    const answered = once(socket, 'message').then(([datagram, sender]) => ({ text: (datagram as Buffer).toString('latin1'), from: (sender as { port: number }).port }))
    const timeout = new Promise<never>((_, fail) => setTimeout(() => fail(new Error('No answer of the hub after ' + WAIT_MS + ' ms')), WAIT_MS))
    return {
        send: (datagram, port, host = '127.0.0.1') => socket.send(Buffer.from(datagram, 'latin1'), port, host),
        firstAnswer: Promise.race([answered, timeout]),
        close: () => new Promise<void>(done => socket.close(() => done()))
    }
}

// What the hub answers to its first datagram, the request of a buzzer, sent to its discovery port.
async function answerOfTheHub(discoveryPort: number, host?: string): Promise<Answer> {
    const buzzer = await buzzerLookingForTheHub()
    try {
        buzzer.send(DISCOVERY_REQUEST, discoveryPort, host)
        return await buzzer.firstAnswer
    } finally {
        await buzzer.close()
    }
}

describe('hub discovery by the buzzers (US-023)', () => {
    it('US-023/CA-2 answers the request of a buzzer, from its discovery port to the port of the buzzer, with the service and its HTTP port in one line of JSON, the discovery port being the HTTP port', async () => {
        const { port } = await startHubOnFreePort()

        expect(await answerOfTheHub(port)).toEqual({ text: '{"service":"buzzolive-hub","port":' + port + '}', from: port })
    }, TEST_TIMEOUT_MS)

    it('US-023/CA-1 and CA-2 answers on the UDP port written in DISCOVERY_PORT with its HTTP port, not the discovery one', async () => {
        const discoveryPort = await freeUdpPort()
        const { port } = await startHubOnFreePort({ DISCOVERY_PORT: String(discoveryPort) })

        expect(await answerOfTheHub(discoveryPort)).toEqual({ text: '{"service":"buzzolive-hub","port":' + port + '}', from: discoveryPort })
    }, TEST_TIMEOUT_MS)

    it.skipIf(NO_NON_LOOPBACK_IPV4)('US-023/CA-1 answers on the first IPv4 address that is not a loopback one, not on the loopback alone', async () => {
        const { port } = await startHubOnFreePort()

        expect((await answerOfTheHub(port, FIRST_NON_LOOPBACK_IPV4)).from).toBe(port)
    }, TEST_TIMEOUT_MS)

    // The preloaded module has the hub bind another UDP port than 47000, so that the real 47000 of the machine is neither needed nor opened.
    it('US-023/CA-1 asks to bind the UDP port 47000 when DISCOVERY_PORT is absent, then listens', async () => {
        await startHubOnFreePort(withRequestedPortsRecorded({ DISCOVERY_PORT: undefined }), { beforeEachAttempt: () => rmSync(requestedPortsFile(), { force: true }) })

        expect(requestedDiscoveryPorts()).toEqual([String(DEFAULT_DISCOVERY_PORT)])
    }, TEST_TIMEOUT_MS)

    it.each([
        ['another text', 'HELLO'],
        ['13 other bytes', 'BUZZOLIVE!HUB'],
        ['a prefix of the request', 'BUZZOLIVE?'],
        ['the request in lower case', 'buzzolive?hub'],
        ['the request followed by a line feed', DISCOVERY_REQUEST + '\n'],
        ['the request followed by a byte', DISCOVERY_REQUEST + 'X'],
        ['an empty datagram', '']
    ])('US-023/CA-3 does not answer %s, keeps running and answers the next request', async (_name, datagram) => {
        const { hub, port } = await startHubOnFreePort()
        const buzzer = await buzzerLookingForTheHub()
        try {
            buzzer.send(datagram, port)
            buzzer.send(DISCOVERY_REQUEST, port)

            expect(await buzzer.firstAnswer).toEqual({ text: '{"service":"buzzolive-hub","port":' + port + '}', from: port })
            expect(hub.child.exitCode).toBeNull()
        } finally {
            await buzzer.close()
        }
    }, TEST_TIMEOUT_MS)

    it.each(['', 'abc', '0', '65536', ' 47000', '+47000', '4.7'])('US-023/CA-4 refuses to start when DISCOVERY_PORT is %j: exit code 1, a message naming DISCOVERY_PORT and its rule without repeating the value, no UDP port asked for, no database created', async (invalid) => {
        const hub = await refusedHub({ DISCOVERY_PORT: invalid })

        expect(hub.errors()).toContain(DISCOVERY_PORT_REFUSAL)
        expect(hub.errors().replace(DISCOVERY_PORT_REFUSAL, '')).not.toContain(invalid.trim() || 'DISCOVERY_PORT')
        expect(requestedDiscoveryPorts()).toEqual([])
        expect(filesOfWorkDirectory()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it('US-023/CA-4 accepts leading zeros in DISCOVERY_PORT, as in PORT', async () => {
        const discoveryPort = await freeUdpPort()
        const { port } = await startHubOnFreePort({ DISCOVERY_PORT: '0' + discoveryPort })

        expect((await answerOfTheHub(discoveryPort)).text).toBe('{"service":"buzzolive-hub","port":' + port + '}')
    }, TEST_TIMEOUT_MS)

    it.each([
        ['JWT_SECRET', { JWT_SECRET: 'short' }],
        ['MAX_REQUESTS_PER_MINUTE', { MAX_REQUESTS_PER_MINUTE: 'abc' }],
        ['MAX_WS_CONNECTIONS_PER_MINUTE', { MAX_WS_CONNECTIONS_PER_MINUTE: 'abc' }]
    ] as const)('US-023/CA-4 reports only the %s error, with exit code 1, when DISCOVERY_PORT is invalid too', async (variable, overrides) => {
        const hub = await refusedHub({ ...overrides, DISCOVERY_PORT: 'abc' })

        expect(hub.errors()).toContain(variable)
        expect(hub.errors()).not.toContain('DISCOVERY_PORT')
    }, TEST_TIMEOUT_MS)

    it('US-023/CA-4 reports only the PORT error, with exit code 1, when DISCOVERY_PORT is invalid too', async () => {
        const hub = await refusedHub({ DISCOVERY_PORT: 'abc' }, 'abc')

        expect(hub.errors()).toMatch(/^Server starting failed: PORT /m)
        expect(hub.errors()).not.toContain('DISCOVERY_PORT')
    }, TEST_TIMEOUT_MS)

    it('US-023/CA-4 reports only the DISCOVERY_PORT error, with exit code 1, when SQLITE_DB_PATH is empty too', async () => {
        const hub = await refusedHub({ DISCOVERY_PORT: 'abc', SQLITE_DB_PATH: '' })

        expect(hub.errors()).toContain(DISCOVERY_PORT_REFUSAL)
        expect(hub.errors()).not.toContain('SQLITE_DB_PATH')
    }, TEST_TIMEOUT_MS)

    it('US-023/CA-5 refuses to start when its UDP port is already in use: exit code 1, the system cause on the error output, never asks to listen in HTTP', async () => {
        const holder = await occupyUdpPort()
        try {
            const hub = await refusedHub({ DISCOVERY_PORT: String(holder.port) })

            expect(hub.errors()).toMatch(/^Server starting failed: bind EADDRINUSE/m)
            expect(hub.standardOutput()).not.toMatch(/Server listening at/)
            expect(requestedDiscoveryPorts()).toEqual([String(holder.port)])
        } finally {
            await holder.release()
        }
    }, TEST_TIMEOUT_MS)
})

// The connection attempts come from one address (127.0.0.1): the attempts up to the ceiling open, the next one is closed with 4006 (US-009/CA-26).
describe('hub WebSocket connection rate limit (MAX_WS_CONNECTIONS_PER_MINUTE)', () => {
    // `attempts - 1` connections are opened and awaited, then the last one is tried: its closing is the answer.
    async function closeCodeOfAttempt(port: number, attempts: number): Promise<number> {
        const opened = Array.from({ length: attempts - 1 }, () => new WebSocket('ws://127.0.0.1:' + port + '/ws'))
        const last = new WebSocket('ws://127.0.0.1:' + port + '/ws')
        try {
            await Promise.all(opened.map(socket => new Promise<void>((open, fail) => { socket.once('open', () => open()); socket.once('error', fail) })))
            return await new Promise<number>((closed, fail) => { last.once('close', code => closed(code)); last.once('error', fail) })
        } finally {
            [...opened, last].forEach(socket => socket.close())
        }
    }

    it('US-009/CA-26 closes the 4th connection of a minute from the same address with 4006 when MAX_WS_CONNECTIONS_PER_MINUTE is 3', async () => {
        const { port } = await startHubOnFreePort({ MAX_WS_CONNECTIONS_PER_MINUTE: '3' })

        expect(await closeCodeOfAttempt(port, 4)).toBe(4006)
    }, TEST_TIMEOUT_MS)

    it('US-009/CA-26 closes the 16th connection of a minute from the same address with 4006 when MAX_WS_CONNECTIONS_PER_MINUTE is absent', async () => {
        const { port } = await startHubOnFreePort({ MAX_WS_CONNECTIONS_PER_MINUTE: undefined })

        expect(await closeCodeOfAttempt(port, 16)).toBe(4006)
    }, TEST_TIMEOUT_MS)

    it('US-009/CA-26 does not close the 3rd connection of a minute when MAX_WS_CONNECTIONS_PER_MINUTE is 3', async () => {
        const { port } = await startHubOnFreePort({ MAX_WS_CONNECTIONS_PER_MINUTE: '3' })
        const sockets = Array.from({ length: 3 }, () => new WebSocket('ws://127.0.0.1:' + port + '/ws'))
        const closes: number[] = []
        sockets.forEach(socket => socket.on('close', code => closes.push(code)))
        try {
            await Promise.all(sockets.map(socket => new Promise<void>((open, fail) => { socket.once('open', () => open()); socket.once('error', fail) })))
            await new Promise(done => setTimeout(done, 300))
            expect(closes).toEqual([])
        } finally {
            sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)
})

// US-003/CA-13 on the real process: the real hub lets the limit of requests of a minute through `POST /api/v1/token` from one
// address and refuses the next one with the standard 429. The rule and the standard body are proved by token-route.test.ts and
// rate-limit-middleware.test.ts with a low limit injected; here we prove that index.ts wires the limit of the environment of
// the hub (ProcessEnvironment) to the token route: 100 by default, the value of MAX_REQUESTS_PER_MINUTE when it is written in
// the environment of the process. The content of the answers under the limit is not asserted, only the absence of 429.
// A value written in a .env file of the working directory (the temporary one here) is applied too, and the real environment wins over it.
// Out of scope: an invalid value in the real environment (empty, 0, not a number: refused, see the startup block above), the quotes, blanks
// and ` #` of a .env for this variable (the CDC is silent), trustProxy.
describe('hub token rate limit (MAX_REQUESTS_PER_MINUTE)', () => {
    async function startTokenHub(overrides: Record<string, string | undefined>): Promise<() => Promise<Response>> {
        const databasePath = join(workDirectory, 'hub.db')
        seedAccounts(databasePath)
        const { port } = await startHubOnFreePort({ SQLITE_DB_PATH: databasePath, ...overrides })
        return () => fetch('http://127.0.0.1:' + port + '/api/v1/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'an-admin-password-1' }) })
    }

    it('US-003/CA-13 answers the 101st POST /api/v1/token of a minute from the same address with 429 RATE_LIMIT_EXCEEDED and Retry-After 60 when MAX_REQUESTS_PER_MINUTE is absent', async () => {
        await expectRefusedAfter(100, await startTokenHub({ MAX_REQUESTS_PER_MINUTE: undefined }))
    }, TEST_TIMEOUT_MS)

    it('US-003/CA-13 answers the 4th POST /api/v1/token of a minute from the same address with 429 RATE_LIMIT_EXCEEDED and Retry-After 60 when MAX_REQUESTS_PER_MINUTE is 3 in the real environment', async () => {
        await expectRefusedAfter(3, await startTokenHub({ MAX_REQUESTS_PER_MINUTE: '3' }))
    }, TEST_TIMEOUT_MS)

    it('US-003/CA-13 answers the 4th POST /api/v1/token of a minute from the same address with 429 RATE_LIMIT_EXCEEDED and Retry-After 60 when MAX_REQUESTS_PER_MINUTE is 3 in a .env file and absent from the real environment', async () => {
        writeFileSync(join(workDirectory, '.env'), 'MAX_REQUESTS_PER_MINUTE=3\n')

        await expectRefusedAfter(3, await startTokenHub({ MAX_REQUESTS_PER_MINUTE: undefined }))
    }, TEST_TIMEOUT_MS)

    it('US-003/CA-13 applies the MAX_REQUESTS_PER_MINUTE of the real environment (3) rather than the one of the .env file (5)', async () => {
        writeFileSync(join(workDirectory, '.env'), 'MAX_REQUESTS_PER_MINUTE=5\n')

        await expectRefusedAfter(3, await startTokenHub({ MAX_REQUESTS_PER_MINUTE: '3' }))
    }, TEST_TIMEOUT_MS)

    it('US-003/CA-21 applies the MAX_REQUESTS_PER_MINUTE of the real environment (3) when the .env file has an empty one', async () => {
        writeFileSync(join(workDirectory, '.env'), 'MAX_REQUESTS_PER_MINUTE=\n')

        await expectRefusedAfter(3, await startTokenHub({ MAX_REQUESTS_PER_MINUTE: '3' }))
    }, TEST_TIMEOUT_MS)
})

// US-005/CA-52 and CA-RateLimit (SECURITE-TRANSVERSALE) on the real process: each of the five routes of the questions lets the limit of
// requests of a minute through from one address and refuses the next one with the standard 429, Retry-After 60. The rule is proved by
// question-route.test.ts with a low limit injected; here we prove that index.ts wires the limit of the environment of the hub to the
// questions plugin (3 when MAX_REQUESTS_PER_MINUTE is 3, 100 when it is absent). Every route is tested alone, on a fresh hub, so that
// the refusal can only come from the counter of that route; DELETE lives in a child plugin of the questions plugin and is proved too.
// The requests carry a valid admin token signed with the JWT_SECRET of the hub, so that the route answers normally under the limit; the
// status of those answers is not asserted (only the absence of 429). The default (100) is proved on GET /api/v1/questions only.
// Out of scope: the themes, an unknown route, trustProxy, and whether the plugins share one counter (the CDC is silent).
describe('hub questions rate limit (MAX_REQUESTS_PER_MINUTE)', () => {
    const QUESTION_ID = '0190f3a2-7b1c-7d4e-8a5f-123456789abc'
    const ROUTES = [
        { name: 'POST /api/v1/questions', method: 'POST', path: '/api/v1/questions', hasBody: true },
        { name: 'GET /api/v1/questions', method: 'GET', path: '/api/v1/questions', hasBody: false },
        { name: 'GET /api/v1/questions/:id', method: 'GET', path: '/api/v1/questions/' + QUESTION_ID, hasBody: false },
        { name: 'PUT /api/v1/questions/:id', method: 'PUT', path: '/api/v1/questions/' + QUESTION_ID, hasBody: true },
        { name: 'DELETE /api/v1/questions/:id', method: 'DELETE', path: '/api/v1/questions/' + QUESTION_ID, hasBody: false }
    ] as const

    it.each(ROUTES)('US-005/CA-52 answers the 4th $name of a minute from the same address with 429 RATE_LIMIT_EXCEEDED and Retry-After 60 when MAX_REQUESTS_PER_MINUTE is 3', async (route) => {
        await expectRefusedAfter(3, await startHubRequestingAsAdmin({ MAX_REQUESTS_PER_MINUTE: '3' }, route))
    }, TEST_TIMEOUT_MS)

    it('US-005/CA-52 answers the 101st GET /api/v1/questions of a minute from the same address with 429 RATE_LIMIT_EXCEEDED and Retry-After 60 when MAX_REQUESTS_PER_MINUTE is absent', async () => {
        await expectRefusedAfter(100, await startHubRequestingAsAdmin({ MAX_REQUESTS_PER_MINUTE: undefined }, ROUTES[1]))
    }, TEST_TIMEOUT_MS)
})


// US-004/CA-34 and CA-RateLimit (SECURITE-TRANSVERSALE) on the real process: each of the five routes of the themes lets the limit of
// requests of a minute through from one address and refuses the next one with the standard 429, Retry-After 60. The rule is proved by
// theme-route.test.ts with a low limit injected; here we prove that index.ts wires the limit of the environment of the hub to the
// themes plugin (3 when MAX_REQUESTS_PER_MINUTE is 3, 100 when it is absent). Every route is tested alone, on a fresh hub, so that
// the refusal can only come from the counter of that route; DELETE lives in a child plugin of the themes plugin and is proved too.
// The requests carry a valid admin token signed with the JWT_SECRET of the hub, so that the route answers normally under the limit; the
// status of those answers is not asserted (only the absence of 429). The default (100) is proved on GET /api/v1/themes only (US-003/CA-13).
// Out of scope: the questions and the tokens (blocks above), an unknown route, trustProxy, and whether the plugins share one counter (the CDC is silent).
describe('hub themes rate limit (MAX_REQUESTS_PER_MINUTE)', () => {
    const THEME_ID = '0190f3a2-7b1c-7d4e-8a5f-123456789abc'
    const ROUTES = [
        { name: 'POST /api/v1/themes', method: 'POST', path: '/api/v1/themes', hasBody: true },
        { name: 'GET /api/v1/themes', method: 'GET', path: '/api/v1/themes', hasBody: false },
        { name: 'GET /api/v1/themes/:id', method: 'GET', path: '/api/v1/themes/' + THEME_ID, hasBody: false },
        { name: 'PUT /api/v1/themes/:id', method: 'PUT', path: '/api/v1/themes/' + THEME_ID, hasBody: true },
        { name: 'DELETE /api/v1/themes/:id', method: 'DELETE', path: '/api/v1/themes/' + THEME_ID, hasBody: false }
    ] as const

    it.each(ROUTES)('US-004/CA-34 answers the 4th $name of a minute from the same address with 429 RATE_LIMIT_EXCEEDED and Retry-After 60 when MAX_REQUESTS_PER_MINUTE is 3', async (route) => {
        await expectRefusedAfter(3, await startHubRequestingAsAdmin({ MAX_REQUESTS_PER_MINUTE: '3' }, route))
    }, TEST_TIMEOUT_MS)

    it('US-004/CA-34 answers the 101st GET /api/v1/themes of a minute from the same address with 429 RATE_LIMIT_EXCEEDED and Retry-After 60 when MAX_REQUESTS_PER_MINUTE is absent', async () => {
        await expectRefusedAfter(100, await startHubRequestingAsAdmin({ MAX_REQUESTS_PER_MINUTE: undefined }, ROUTES[1]))
    }, TEST_TIMEOUT_MS)
})

// US-004/CA-10, CA-11, CA-25a and CA-29a (decision #98) on the real process: the three routes of a theme by id judge the form of the id,
// not its version. The rule is proved by theme-route.test.ts with an injected validator that refuses everything; here we prove that index.ts
// gives the routes the validator of the form (a well formed id of another version than 7, the id of the example of CA-10, is not refused,
// a malformed one is). The requests carry a valid admin token signed with the JWT_SECRET of the hub. A theme is created by the real POST
// only for CA-31a (the content type of a DELETE is ignored, a text/plain DELETE of an existing theme answers 204).
// Out of scope: the other checks of the PUT (decisions #99 and #100), the rate limit (block above).
describe('hub themes by id: the form of the id is judged, not its version (decision #98)', () => {
    const NOT_V7_ID = '018e4f5a-0000-0000-0000-000000000000'
    const MALFORMED_IDS = ['not-a-uuid', '12345', '018e4f5a-0000-0000-0000-00000000000', '018e4f5a-0000-0000-0000-0000000000000', 'g18e4f5a-0000-0000-0000-000000000000']
    const INVALID_UUID = { status: 400, error: 'INVALID_UUID', message: 'The provided ID is not a valid UUID.' }
    const NOT_FOUND = { status: 404, error: 'NOT_FOUND', message: 'The requested theme was not found.' }

    async function startThemesHub(): Promise<(method: string, path: string, init?: { contentType?: string, body?: string }) => Promise<Response>> {
        const { port } = await startHubOnFreePort()
        const token = signedToken(JWT_SECRET, 'admin')
        return (method, path, init = {}) => fetch('http://127.0.0.1:' + port + path, {
            method,
            headers: { Authorization: 'Bearer ' + token, ...(init.contentType === undefined ? {} : { 'Content-Type': init.contentType }) },
            body: init.body
        })
    }

    it('US-004/CA-10 answers 404 NOT_FOUND to a GET of a well formed id of another version than 7', async () => {
        const request = await startThemesHub()

        const response = await request('GET', '/api/v1/themes/' + NOT_V7_ID)

        expect(response.status).toBe(404)
        expect(await response.json()).toEqual(NOT_FOUND)
    }, TEST_TIMEOUT_MS)

    it('US-004/CA-11, CA-25a and CA-29a answers 400 INVALID_UUID to a malformed id on GET, PUT and DELETE', async () => {
        const request = await startThemesHub()

        for (const id of MALFORMED_IDS) {
            const answers = [
                await request('GET', '/api/v1/themes/' + id),
                await request('PUT', '/api/v1/themes/' + id, { contentType: 'application/json', body: JSON.stringify({ name: 'Musique' }) }),
                await request('DELETE', '/api/v1/themes/' + id)
            ]
            for (const answer of answers) {
                expect([id, answer.status, await answer.json()]).toEqual([id, 400, INVALID_UUID])
            }
        }
    }, TEST_TIMEOUT_MS)

    it('US-004/CA-25 and CA-29 answers 404 NOT_FOUND to a PUT and to a DELETE of a well formed id of another version than 7', async () => {
        const request = await startThemesHub()

        const put = await request('PUT', '/api/v1/themes/' + NOT_V7_ID, { contentType: 'application/json', body: JSON.stringify({ name: 'Musique' }) })
        const remove = await request('DELETE', '/api/v1/themes/' + NOT_V7_ID)

        expect([put.status, await put.json()]).toEqual([404, NOT_FOUND])
        expect([remove.status, await remove.json()]).toEqual([404, NOT_FOUND])
    }, TEST_TIMEOUT_MS)

    it('US-004/CA-31a answers 204 to a DELETE of an existing theme sent with a text/plain content type, then 404 to a GET of it', async () => {
        const request = await startThemesHub()
        const created = await request('POST', '/api/v1/themes', { contentType: 'application/json', body: JSON.stringify({ name: 'Musique' }) })
        const { id } = await created.json() as { id: string }

        const remove = await request('DELETE', '/api/v1/themes/' + id, { contentType: 'text/plain', body: 'ignored' })
        const read = await request('GET', '/api/v1/themes/' + id)

        expect(created.status).toBe(201)
        expect(remove.status).toBe(204)
        expect(read.status).toBe(404)
    }, TEST_TIMEOUT_MS)
})

// SECURITE-TRANSVERSALE (CA-Bearer, token expiré) on the real process: a token whose `exp` is really in the past is refused with the standard
// 401, like a missing one, while a token signed the same way with an `exp` in the future is accepted. The tokens are signed for real with the JWT_SECRET
// of the hub (no `jwt.verify` stubbed, no fake clock), so that only the real verification of the expiry can tell the two sides of the border apart.
// Out of scope: the WebSocket (token_expired, proved by its own tests), the reason of the refusal (the middleware does not tell expired from invalid).
describe('hub token expiry over HTTP (CA-Bearer): a really expired token is refused with 401', () => {
    const UNAUTHORIZED = { status: 401, error: 'UNAUTHORIZED', message: 'Authentication token is missing or invalid.' }

    async function listThemesWithTokenExpiring(secondsFromNow: number): Promise<Response> {
        const { port } = await startHubOnFreePort()
        const issuedAt = Math.floor(Date.now() / 1000) - 7200
        const token = signedToken(JWT_SECRET, 'admin', { iat: issuedAt, exp: Math.floor(Date.now() / 1000) + secondsFromNow })
        return fetch('http://127.0.0.1:' + port + '/api/v1/themes', { headers: { Authorization: 'Bearer ' + token } })
    }

    it.each([-1, -3600])('answers 401 UNAUTHORIZED to a token expired %i seconds ago', async (secondsFromNow) => {
        const response = await listThemesWithTokenExpiring(secondsFromNow)

        expect([response.status, await response.json()]).toEqual([401, UNAUTHORIZED])
    }, TEST_TIMEOUT_MS)

    it('answers 200 to the same token while it is not expired yet', async () => {
        const response = await listThemesWithTokenExpiring(3600)

        expect(response.status).toBe(200)
    }, TEST_TIMEOUT_MS)
})

// US-003/CA-13 and CA-RateLimit (SECURITE-TRANSVERSALE, decisions #35, #36, #37 and #96 point 1) on the real process: an unknown URL is under the
// limit of requests of a minute. Under it, it answers the standard 404 NOT_FOUND of CA-UnknownRoute; the next request from the same address is
// refused with the standard 429, Retry-After 60, which comes before the 404. The rule is proved on the assembled server by server.test.ts (CA-UnknownRoute, rate limited) with a low limit injected;
// here we prove that index.ts wires the limit of the environment of the hub to the unknown route (3 when MAX_REQUESTS_PER_MINUTE is 3, 100 when it
// is absent). Each test sends requests to the unknown URL only, on a fresh hub, with no token (an unknown URL needs none), so that the refusal can
// only come from the counter of the unknown route.
// Out of scope: /ws, the known routes, a fixed or sliding window and trustProxy (decisions #96 and #97, proved on the assembled server by server.test.ts); no test here depends on them.
describe('hub unknown route rate limit (MAX_REQUESTS_PER_MINUTE)', () => {
    const UNKNOWN_URL = '/nope'

    async function startUnknownRouteHub(overrides: Record<string, string | undefined>): Promise<() => Promise<Response>> {
        const { port } = await startHubOnFreePort(overrides)
        return () => fetch('http://127.0.0.1:' + port + UNKNOWN_URL)
    }

    // Under the limit every answer is the standard 404 (status and body asserted on each one); the next one is the standard 429.
    async function expectNotFoundThenRefusedAfter(limit: number, request: () => Promise<Response>): Promise<void> {
        for (let i = 1; i <= limit; i++) {
            const answer = await request()

            expect(answer.status, 'request ' + i + ' of ' + limit).toBe(404)
            expect(await answer.json(), 'request ' + i + ' of ' + limit).toEqual({ status: 404, error: 'NOT_FOUND', message: 'The requested resource was not found.' })
        }
        const refused = await request()

        expect(refused.status).toBe(429)
        expect(refused.headers.get('retry-after')).toBe('60')
        expect(await refused.json()).toEqual({ status: 429, error: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests. Please retry in 60 seconds.' })
    }

    it('US-003/CA-13 answers 404 NOT_FOUND to the 3 first GET of an unknown URL of a minute from the same address, then the 4th with 429 RATE_LIMIT_EXCEEDED and Retry-After 60, when MAX_REQUESTS_PER_MINUTE is 3', async () => {
        await expectNotFoundThenRefusedAfter(3, await startUnknownRouteHub({ MAX_REQUESTS_PER_MINUTE: '3' }))
    }, TEST_TIMEOUT_MS)

    it('US-003/CA-13 answers 404 NOT_FOUND to the 100 first GET of an unknown URL of a minute from the same address, then the 101st with 429 RATE_LIMIT_EXCEEDED and Retry-After 60, when MAX_REQUESTS_PER_MINUTE is absent', async () => {
        await expectNotFoundThenRefusedAfter(100, await startUnknownRouteHub({ MAX_REQUESTS_PER_MINUTE: undefined }))
    }, TEST_TIMEOUT_MS)
})

// A request to a hub, sent with a bearer token: JSON in, the raw response out.
type HubRequest = (method: string, path: string, body?: unknown) => Promise<Response>

function requestAs(port: number, token: string): HubRequest {
    return (method, path, body) => fetch('http://127.0.0.1:' + port + path, {
        method,
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body)
    })
}

type QuestionType = 'MCQ' | 'SPEED'

// Questions of a new theme, created by the real API, one for each type given, in that order: the title ends with the number of the question, the correct answer is Paris
// (the first proposition of a MCQ).
async function createQuestions(request: HubRequest, types: QuestionType[], timeLimit: number): Promise<string[]> {
    const theme = await (await request('POST', '/api/v1/themes', { name: 'Géographie' })).json() as { id: string }
    const ids: string[] = []
    for (const [index, type] of types.entries()) {
        const choices = type === 'MCQ' ? { choices: ['Paris', 'Lyon', 'Nice', 'Lille'] } : {}
        const created = await request('POST', '/api/v1/questions', {
            type, theme_id: theme.id, title: 'Quelle est la capitale numéro ' + (index + 1), correct_answer: 'Paris', level: 1, time_limit: timeLimit, points: 10, ...choices
        })
        ids.push((await created.json() as { id: string }).id)
    }
    return ids
}

// Ten questions of a new theme: the least a quiz is made of (US-008 CA-5). SPEED unless the type is given.
async function createTenQuestions(request: HubRequest, type: QuestionType = 'SPEED', timeLimit = 30): Promise<string[]> {
    return await createQuestions(request, Array<QuestionType>(10).fill(type), timeLimit)
}

// US-020 on the real process, started in a folder that is not the root of the repository (startHub runs it from a temporary directory):
// the version comes from the package.json file beside src/, found from the module and not from the working directory, and is read without a WARN.
// The rules on the body, the Content-Type and the 405 are proved on the assembled server by health-routes-server.test.ts.
describe('hub health (US-020)', () => {
    const REPOSITORY_ROOT = resolve(__dirname, '..')
    const PACKAGE_VERSION = (JSON.parse(readFileSync(join(REPOSITORY_ROOT, 'package.json'), 'utf8')) as { version: string }).version

    async function startHealthHub(): Promise<{ hub: Hub, url: string }> {
        const { hub, port } = await startHubOnFreePort()
        return { hub, url: 'http://127.0.0.1:' + port + '/api/v1/health' }
    }

    it('US-020/CA-1 to CA-5 answers 200 without a token with the version of package.json, not unknown, when the hub runs from another folder', async () => {
        expect(workDirectory).not.toBe(REPOSITORY_ROOT)
        const { hub, url } = await startHealthHub()

        const before = Date.now()
        const response = await fetch(url)
        const body = await response.json() as Record<string, unknown>
        const after = Date.now()

        expect(response.status).toBe(200)
        expect(Object.keys(body).sort()).toEqual(['status', 'timestamp', 'uptime_seconds', 'version'])
        expect(body.status).toBe('ok')
        expect(body.version).toBe(PACKAGE_VERSION)
        expect(body.version).not.toBe('unknown')
        expect(Number.isInteger(body.uptime_seconds)).toBe(true)
        expect(body.uptime_seconds).toBeGreaterThanOrEqual(0)
        expect(body.uptime_seconds).toBeLessThan(WAIT_MS / 1000)
        expect(body.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
        expect(Date.parse(body.timestamp as string)).toBeGreaterThanOrEqual(before - 1000)
        expect(Date.parse(body.timestamp as string)).toBeLessThanOrEqual(after + 1000)
        expect(hub.console()).not.toContain('Unable to read the version')
    }, TEST_TIMEOUT_MS)

    it('US-020/CA-6 and CA-7 answers 200 to a GET sent over a socket with an invalid JSON body, and 405 with Allow GET to a POST', async () => {
        const { url } = await startHealthHub()

        const get = await new Promise<number | undefined>((done, fail) => {
            const request = httpRequest(url, { method: 'GET', headers: { 'Content-Type': 'application/json', 'Content-Length': '4' } }, response => { response.resume(); done(response.statusCode) })
            request.once('error', fail)
            request.end('{bad')
        })
        const post = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' })

        expect(get).toBe(200)
        expect(post.status).toBe(405)
        expect(post.headers.get('allow')).toBe('GET')
    }, TEST_TIMEOUT_MS)
})

// US-008/CA-1 to CA-9, CA-45 and CA-47 on the real process: index.ts wires the quiz route to the real service and repositories of the hub
// (the same database as the questions) and to the limit of requests of a minute. The rules are proved by the tests of src/quizzes/; here
// a quiz is created from questions created by the real API, then refused for its name and for an unknown question. The requests carry a
// valid admin token signed with the JWT_SECRET of the hub. Out of scope: the other checks of the creation (proved on the assembled server).
describe('hub quizzes (US-008)', () => {
    async function startQuizzesHub(overrides: Record<string, string | undefined> = {}): Promise<HubRequest> {
        const { port, token } = await startHubForAdmin(overrides)
        return requestAs(port, token)
    }

    it('US-008/CA-1, CA-4 and CA-8 creates a quiz from ten questions of the hub, then refuses the same name and an unknown question', async () => {
        const request = await startQuizzesHub()
        const questionIds = await createTenQuestions(request)

        const created = await request('POST', '/api/v1/quizzes', { name: 'Culture générale', question_ids: [...questionIds].reverse() })
        const sameName = await request('POST', '/api/v1/quizzes', { name: 'CULTURE générale', question_ids: questionIds })
        const unknown = await request('POST', '/api/v1/quizzes', { name: 'Autre quiz', question_ids: ['018e4f5a-0000-0000-0000-000000000000', ...questionIds.slice(1)] })

        expect([created.status, await created.json()]).toEqual([201, {
            id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/) as unknown,
            name: 'Culture générale', question_count: 10, created_at: expect.any(String) as unknown, last_updated_at: null
        }])
        expect([sameName.status, (await sameName.json() as { error: string }).error]).toEqual([409, 'QUIZ_ALREADY_EXISTS'])
        expect([unknown.status, (await unknown.json() as { error: string }).error]).toEqual([404, 'QUESTION_NOT_FOUND'])
    }, TEST_TIMEOUT_MS)

    it('US-008/CA-27, CA-31, CA-32, CA-33 and CA-34 updates a quiz of the hub with a new name and another question, and refuses a malformed id, an id that is not the quiz\'s, a repeated name taken by another quiz and an unknown quiz', async () => {
        const request = await startQuizzesHub()
        const questionIds = await createQuestions(request, Array<QuestionType>(11).fill('MCQ'), 30)
        const quiz = await (await request('POST', '/api/v1/quizzes', { name: 'Culture générale', question_ids: questionIds.slice(0, 10) })).json() as { id: string }
        await request('POST', '/api/v1/quizzes', { name: 'Histoire de France', question_ids: questionIds.slice(1) })
        const replaced = [...questionIds.slice(1, 10).reverse(), questionIds[10] ?? '']

        const updated = await request('PUT', '/api/v1/quizzes/' + quiz.id, { name: 'Culture générale bis', question_ids: replaced })
        const read = await request('GET', '/api/v1/quizzes/' + quiz.id)
        const malformed = await request('PUT', '/api/v1/quizzes/pas-un-uuid', { name: 'Culture générale bis', question_ids: replaced })
        const mismatch = await request('PUT', '/api/v1/quizzes/' + quiz.id, { id: '018e4f5a-0000-0000-0000-000000000000', name: 'Culture générale bis', question_ids: replaced })
        const taken = await request('PUT', '/api/v1/quizzes/' + quiz.id, { name: 'HISTOIRE de France', question_ids: replaced })
        const unknown = await request('PUT', '/api/v1/quizzes/018e4f5a-0000-0000-0000-000000000000', { name: 'Culture générale bis', question_ids: replaced })

        expect([updated.status, await updated.json()]).toEqual([200, {
            id: quiz.id, name: 'Culture générale bis', question_count: 10, created_at: expect.any(String) as unknown, last_updated_at: expect.any(String) as unknown
        }])
        expect([read.status, (await read.json() as { question_ids: string[] }).question_ids]).toEqual([200, replaced])
        expect([malformed.status, (await malformed.json() as { error: string }).error]).toEqual([400, 'INVALID_UUID'])
        expect([mismatch.status, (await mismatch.json() as { error: string }).error]).toEqual([400, 'ID_MISMATCH'])
        expect([taken.status, (await taken.json() as { error: string }).error]).toEqual([409, 'QUIZ_ALREADY_EXISTS'])
        expect([unknown.status, (await unknown.json() as { error: string }).error]).toEqual([404, 'NOT_FOUND'])
    }, TEST_TIMEOUT_MS)

    it('US-008/CA-47 answers the 4th POST /api/v1/quizzes of a minute from the same address with 429 RATE_LIMIT_EXCEEDED and Retry-After 60 when MAX_REQUESTS_PER_MINUTE is 3', async () => {
        const send = await startHubRequestingAsAdmin({ MAX_REQUESTS_PER_MINUTE: '3' }, { method: 'POST', path: '/api/v1/quizzes', hasBody: true })

        // The route is reached (the body `{}` misses the name: 400, where an unknown route would answer 404), and counted.
        for (let attempt = 0; attempt < 3; attempt++) expect((await send()).status).toBe(400)
        await expectRefusedAfter(0, send)
    }, TEST_TIMEOUT_MS)
})

// US-008/CA-43 and CA-44, US-005/CA-44 and CA-44a on the real process: index.ts wires the quiz repository and the game repository of the hub (one database,
// foreign keys active) to the deletion of a question. The rules are proved by src/questions/; here the real API creates the questions and the quiz, and a
// question is played by writing its answer in the database the way a game leaves it (the update of a quiz retires questions from it).
describe('hub deletion of a quiz with its finished games (US-008 CA-36 to CA-42, US-010 CA-52)', () => {
    const STATUS_OF_A_GAME = 'UPDATE T_GAME_GAM SET GAM_STATUS = ? WHERE GAM_ID = ?'
    const ANSWER_OF_A_GAME = "INSERT INTO T_GAME_ANSWER_GAA (GAA_ID, GAA_GAME_ID, GAA_QUESTION_ID, GAA_PARTICIPANT_ORDER, GAA_ANSWER, GAA_TIME_MS, GAA_CREATED_AT) VALUES ('019d9a00-0000-7000-8000-0000000000b1', ?, ?, 1, 'Paris', 3100, '2026-11-29T10:00:32.000Z')"

    // The game gets the status and an answer to the question, written in the database file of the running hub.
    function finish(gameId: string, status: string, questionId: string): void {
        const database = new Database(join(workDirectory, 'hub.db'))
        database.prepare(ANSWER_OF_A_GAME).run(gameId, questionId)
        database.prepare(STATUS_OF_A_GAME).run(status, gameId)
        database.close()
    }

    async function startWithAQuizAndItsGame(): Promise<{ request: HubRequest, ids: string[], quizId: string, gameId: string }> {
        const { port, token } = await startHubForAdmin({})
        const request = requestAs(port, token)
        const ids = await createQuestions(request, Array<QuestionType>(10).fill('MCQ'), 30)
        const quiz = await (await request('POST', '/api/v1/quizzes', { name: 'Culture générale', question_ids: ids })).json() as { id: string }
        const game = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Alice', 'Bob'] })).json() as { id: string }
        return { request, ids, quizId: quiz.id, gameId: game.id }
    }

    it('US-008/CA-38 and US-010/CA-52 refuses with 403 QUIZ_IN_USE to delete the quiz of the active game, and keeps the quiz and the game', async () => {
        const { request, quizId, gameId } = await startWithAQuizAndItsGame()

        const refused = await request('DELETE', '/api/v1/quizzes/' + quizId)
        const quiz = await request('GET', '/api/v1/quizzes/' + quizId)
        const game = await request('GET', '/api/v1/games/' + gameId)

        expect([refused.status, await refused.json()]).toEqual([403, { status: 403, error: 'QUIZ_IN_USE', message: 'Cannot delete this quiz: it is referenced by an active game.' }])
        expect([quiz.status, game.status]).toEqual([200, 200])
    }, TEST_TIMEOUT_MS)

    it('US-008/CA-36, CA-39 and US-005/CA-44a deletes with 204 and no body a quiz whose only game is finished, removes the game with it, and frees its questions', async () => {
        const { request, ids, quizId, gameId } = await startWithAQuizAndItsGame()
        finish(gameId, 'COMPLETED', ids[0] ?? '')

        const deleted = await request('DELETE', '/api/v1/quizzes/' + quizId)
        const quiz = await request('GET', '/api/v1/quizzes/' + quizId)
        const game = await request('GET', '/api/v1/games/' + gameId)
        const question = await request('DELETE', '/api/v1/questions/' + ids[0])

        expect([deleted.status, await deleted.text()]).toEqual([204, ''])
        expect([quiz.status, game.status, question.status]).toEqual([404, 404, 204])
    }, TEST_TIMEOUT_MS)

    it('US-008/decision 175 keeps the finished game when the quiz itself cannot be removed, and answers the standard 500', async () => {
        const { request, ids, quizId, gameId } = await startWithAQuizAndItsGame()
        finish(gameId, 'COMPLETED', ids[0] ?? '')
        const database = new Database(join(workDirectory, 'hub.db'))
        database.prepare("CREATE TRIGGER T_QUIZ_REFUSES_DELETE BEFORE DELETE ON T_QUIZ_QUZ BEGIN SELECT RAISE(ABORT, 'refused'); END").run()
        database.close()

        const failed = await request('DELETE', '/api/v1/quizzes/' + quizId)
        const game = await request('GET', '/api/v1/games/' + gameId)

        expect([failed.status, (await failed.json() as { error: string }).error]).toEqual([500, 'INTERNAL_SERVER_ERROR'])
        expect(game.status).toBe(200)
    }, TEST_TIMEOUT_MS)

    it('US-008/CA-40 and CA-41 answers 404 NOT_FOUND to the id of no quiz and 400 INVALID_UUID to a malformed id, and names DELETE among the methods of a quiz', async () => {
        const { request, quizId } = await startWithAQuizAndItsGame()

        const unknown = await request('DELETE', '/api/v1/quizzes/018e4f5a-0000-0000-0000-000000000000')
        const malformed = await request('DELETE', '/api/v1/quizzes/pas-un-uuid')
        const notAllowed = await request('POST', '/api/v1/quizzes/' + quizId)

        expect([unknown.status, (await unknown.json() as { error: string }).error]).toEqual([404, 'NOT_FOUND'])
        expect([malformed.status, (await malformed.json() as { error: string }).error]).toEqual([400, 'INVALID_UUID'])
        expect([notAllowed.status, notAllowed.headers.get('allow')]).toEqual([405, 'GET, PUT, DELETE'])
    }, TEST_TIMEOUT_MS)
})

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])
const WAV = Buffer.concat([Buffer.from('RIFF'), Buffer.from([4, 0, 0, 0]), Buffer.from('WAVE'), Buffer.from([1, 2, 3, 4])])

// The media of a question uploaded by the real API (US-016 CA-1 and CA-2), with the token given.
function uploadAs(port: number, token: string, questionId: string, type: string, file: Buffer, mimeType: string): Promise<Response> {
    const form = new FormData()
    form.append('type', type)
    form.append('file', new Blob([new Uint8Array(file)], { type: mimeType }), 'media')
    return fetch('http://127.0.0.1:' + port + '/api/v1/questions/' + questionId + '/media', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: form })
}

// The real hub, with a SPEED question that has an image uploaded by the admin.
async function startWithAQuestionAndItsImage() {
    const { port, token } = await startHubForAdmin({})
    const request = requestAs(port, token)
    const [id = ''] = await createQuestions(request, ['SPEED'], 30)
    await uploadAs(port, token, id, 'image', JPEG, 'image/jpeg')
    return { port, token, request, id }
}

describe('hub media of a question (US-016)', () => {
    it('US-016 creates the directory uploads/questions of the working directory at startup, empty', async () => {
        await startHubForAdmin({})

        expect(statSync(join(workDirectory, 'uploads', 'questions')).isDirectory()).toBe(true)
        expect(readdirSync(join(workDirectory, 'uploads', 'questions'))).toEqual([])
    }, TEST_TIMEOUT_MS)

    it('US-016/CA-1, CA-2, CA-5, CA-22 and CA-23 stores an image and an audio under uploads/questions, shows their paths by GET, and removes the files on deletion', async () => {
        const { port, token } = await startHubForAdmin({})
        const request = requestAs(port, token)
        const [id = ''] = await createQuestions(request, ['SPEED'], 30)
        const directory = join(workDirectory, 'uploads', 'questions')

        const image = await uploadAs(port, token, id, 'image', JPEG, 'image/jpeg')
        const audio = await uploadAs(port, token, id, 'audio', WAV, 'audio/wav')
        const shown: unknown = await (await request('GET', '/api/v1/questions/' + id)).json()

        expect(image.status).toBe(200)
        expect(audio.status).toBe(200)
        expect(await audio.json()).toMatchObject({ id, image_path: `/uploads/questions/${id}-image.jpg`, audio_path: `/uploads/questions/${id}-audio.wav` })
        expect(shown).toMatchObject({ image_path: `/uploads/questions/${id}-image.jpg`, audio_path: `/uploads/questions/${id}-audio.wav` })
        expect(readdirSync(directory).sort()).toEqual([`${id}-audio.wav`, `${id}-image.jpg`])
        expect(readFileSync(join(directory, `${id}-image.jpg`)).equals(JPEG)).toBe(true)

        expect((await request('DELETE', `/api/v1/questions/${id}/media/image`)).status).toBe(204)
        expect((await request('DELETE', `/api/v1/questions/${id}/media/audio`)).status).toBe(204)
        expect(readdirSync(directory)).toEqual([])
        expect(await (await request('GET', '/api/v1/questions/' + id)).json()).toMatchObject({ image_path: null, audio_path: null })
    }, TEST_TIMEOUT_MS)

    it('US-016/CA-9 refuses an upload that is not a JPEG for an image with 400 INVALID_MEDIA_TYPE, and writes nothing', async () => {
        const { port, token } = await startHubForAdmin({})
        const [id = ''] = await createQuestions(requestAs(port, token), ['SPEED'], 30)

        const refused = await uploadAs(port, token, id, 'image', WAV, 'audio/wav')

        expect([refused.status, await refused.json()]).toEqual([400, { status: 400, error: 'INVALID_MEDIA_TYPE', message: 'File MIME type is not allowed for the declared media type.' }])
        expect(readdirSync(join(workDirectory, 'uploads', 'questions'))).toEqual([])
    }, TEST_TIMEOUT_MS)

    it('US-016/CA-25 refuses an upload without token with 401', async () => {
        const { port } = await startHubForAdmin({})

        const refused = await uploadAs(port, 'invalid', '0190f3a2-7b1c-7d4e-8a5f-123456789abc', 'image', JPEG, 'image/jpeg')

        expect(refused.status).toBe(401)
    }, TEST_TIMEOUT_MS)

    it('US-016/CA-31, CA-33 to CA-35 and CA-37 serves the image uploaded to a buzzer and to the admin, and refuses a client without a valid token or role and a name that leaves the directory', async () => {
        const { port, token, id } = await startWithAQuestionAndItsImage()
        const path = `/uploads/questions/${id}-image.jpg`
        const tokenOf = (role: string) => signedToken(JWT_SECRET, role)
        const read = (url: string, bearer?: string) => fetch('http://127.0.0.1:' + port + url, { headers: bearer === undefined ? {} : { Authorization: 'Bearer ' + bearer } })
        const contentOf = async (response: Response) => [response.status, response.headers.get('content-type'), response.headers.get('content-length'), Buffer.from(await response.arrayBuffer()).equals(JPEG)]

        const byBuzzer = await read(path, tokenOf('buzzer'))
        const byAdmin = await read(path, token)
        const withoutToken = await read(path)
        const unknownRole = await read(path, tokenOf('superuser'))
        // From uploads/questions, ../../hub.db is the database of the hub, in the working directory.
        const outOfTheDirectory = await read('/uploads/questions/%2e%2e%2f%2e%2e%2fhub.db', tokenOf('buzzer'))

        expect(await contentOf(byBuzzer)).toEqual([200, 'image/jpeg', String(JPEG.length), true])
        expect(await contentOf(byAdmin)).toEqual([200, 'image/jpeg', String(JPEG.length), true])
        expect([withoutToken.status, unknownRole.status, outOfTheDirectory.status]).toEqual([401, 403, 404])
    }, TEST_TIMEOUT_MS)

    it('US-005/CA-44 and CA-44b, US-016/CA-39 deletes the image and the audio of a deleted question from the disk, and answers 404 to a GET of them', async () => {
        const { port, token, request, id } = await startWithAQuestionAndItsImage()
        await uploadAs(port, token, id, 'audio', WAV, 'audio/wav')
        const read = (filename: string) => fetch('http://127.0.0.1:' + port + '/uploads/questions/' + filename, { headers: { Authorization: 'Bearer ' + token } })

        const deletion = await request('DELETE', '/api/v1/questions/' + id)

        expect([deletion.status, await deletion.text()]).toEqual([204, ''])
        expect(readdirSync(join(workDirectory, 'uploads', 'questions'))).toEqual([])
        expect([(await read(`${id}-image.jpg`)).status, (await read(`${id}-audio.wav`)).status]).toEqual([404, 404])
    }, TEST_TIMEOUT_MS)

    it('US-016 starts when the directory uploads/questions exists already, and keeps its files', async () => {
        mkdirSync(join(workDirectory, 'uploads', 'questions'), { recursive: true })
        writeFileSync(join(workDirectory, 'uploads', 'questions', 'kept.jpg'), 'kept')

        await startHubForAdmin({})

        expect(readFileSync(join(workDirectory, 'uploads', 'questions', 'kept.jpg'), 'utf8')).toBe('kept')
    }, TEST_TIMEOUT_MS)
})

// A jingle uploaded by the real API (US-017 CA-1), with the token given.
function uploadSoundAs(port: number, token: string, name: string, file: Buffer): Promise<Response> {
    const form = new FormData()
    form.append('name', name)
    form.append('file', new Blob([new Uint8Array(file)], { type: 'audio/wav' }), 'jingle.wav')
    return fetch('http://127.0.0.1:' + port + '/api/v1/sounds', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: form })
}

describe('hub jingles (US-017)', () => {
    it('US-017 creates the directory uploads/sounds of the working directory at startup, empty', async () => {
        await startHubForAdmin({})

        expect(readdirSync(join(workDirectory, 'uploads', 'sounds'))).toEqual([])
    }, TEST_TIMEOUT_MS)

    it('US-017/CA-1, CA-2, CA-11, CA-15 and CA-18 stores a jingle under uploads/sounds, lists it, reads it and deletes it with its file', async () => {
        const { port, token } = await startHubForAdmin({})
        const request = requestAs(port, token)
        const directory = join(workDirectory, 'uploads', 'sounds')

        const uploaded = await uploadSoundAs(port, token, '  Générique   intro ', WAV)
        const sound = await uploaded.json() as { id: string }
        const listed: unknown = await (await request('GET', '/api/v1/sounds')).json()
        const read = await request('GET', '/api/v1/sounds/' + sound.id)

        expect(uploaded.status).toBe(201)
        expect(sound).toMatchObject({ name: 'Générique intro', filename: sound.id + '.wav', url: '/uploads/sounds/' + sound.id + '.wav' })
        expect(listed).toMatchObject({ data: [sound], page: 1, limit: 20, total: 1, total_pages: 1 })
        expect([read.status, await read.json()]).toEqual([200, sound])
        expect(readFileSync(join(directory, sound.id + '.wav')).equals(WAV)).toBe(true)

        expect((await request('DELETE', '/api/v1/sounds/' + sound.id)).status).toBe(204)
        expect(readdirSync(directory)).toEqual([])
        expect((await request('GET', '/api/v1/sounds/' + sound.id)).status).toBe(404)
    }, TEST_TIMEOUT_MS)

    it('US-017/CA-38 and CA-39 serves the file of the jingle uploaded by the admin to a buzzer and to the admin', async () => {
        const { port, token } = await startHubForAdmin({})
        const sound = await (await uploadSoundAs(port, token, 'Générique intro', WAV)).json() as { url: string }
        const buzzerToken = signedToken(JWT_SECRET, 'buzzer')
        const read = (bearer: string) => fetch('http://127.0.0.1:' + port + sound.url, { headers: { Authorization: 'Bearer ' + bearer } })
        const contentOf = async (response: Response) => [response.status, response.headers.get('content-type'), response.headers.get('content-length'), Buffer.from(await response.arrayBuffer()).equals(WAV)]

        const byBuzzer = await read(buzzerToken)
        const byAdmin = await read(token)

        expect(await contentOf(byBuzzer)).toEqual([200, 'audio/wav', String(WAV.length), true])
        expect(await contentOf(byAdmin)).toEqual([200, 'audio/wav', String(WAV.length), true])
    }, TEST_TIMEOUT_MS)

    it('US-017/CA-9 keeps the jingles of the database for a second hub that starts on it, and refuses their names', async () => {
        const first = await startHubForAdmin({})
        expect((await uploadSoundAs(first.port, first.token, 'Générique intro', WAV)).status).toBe(201)

        const second = await startHubForAdmin({})
        const refused = await uploadSoundAs(second.port, second.token, 'générique INTRO', WAV)

        expect(refused.status).toBe(409)
    }, TEST_TIMEOUT_MS)
})

describe('hub deletion of a question in use (US-008 CA-43 and CA-44, US-005 CA-44a)', () => {
    const ANSWER_OF_A_GAME = "INSERT INTO T_GAME_ANSWER_GAA (GAA_ID, GAA_GAME_ID, GAA_QUESTION_ID, GAA_PARTICIPANT_ORDER, GAA_ANSWER, GAA_TIME_MS, GAA_CREATED_AT) VALUES ('019d9a00-0000-7000-8000-0000000000b1', ?, ?, 1, 'Paris', 3100, '2026-11-29T10:00:32.000Z')"

    // Eleven questions of the real API, the first ten in a quiz: the last one belongs to no quiz.
    async function startWithAQuizOfTenOfElevenQuestions(): Promise<{ request: HubRequest, inQuiz: string, outside: string, quizId: string }> {
        const { port, token } = await startHubForAdmin({})
        const request = requestAs(port, token)
        const ids = await createQuestions(request, Array<QuestionType>(11).fill('MCQ'), 30)
        const quiz = await (await request('POST', '/api/v1/quizzes', { name: 'Culture générale', question_ids: ids.slice(0, 10) })).json() as { id: string }
        return { request, inQuiz: ids[0] ?? '', outside: ids[10] ?? '', quizId: quiz.id }
    }

    async function errorOf(response: Response): Promise<unknown> {
        return [response.status, await response.json()]
    }

    function playQuestion(gameId: string, questionId: string): void {
        const database = new Database(join(workDirectory, 'hub.db'))
        database.prepare(ANSWER_OF_A_GAME).run(gameId, questionId)
        database.close()
    }

    it('US-008/CA-43 refuses with 409 QUESTION_IN_QUIZ to delete a question that belongs to a quiz, and keeps it', async () => {
        const { request, inQuiz } = await startWithAQuizOfTenOfElevenQuestions()

        const refused = await request('DELETE', '/api/v1/questions/' + inQuiz)
        const kept = await request('GET', '/api/v1/questions/' + inQuiz)

        expect(await errorOf(refused)).toEqual([409, { status: 409, error: 'QUESTION_IN_QUIZ', message: 'Cannot delete this question: it belongs to one or more quizzes.' }])
        expect(kept.status).toBe(200)
    }, TEST_TIMEOUT_MS)

    it('US-008/CA-44 and US-005/CA-44 deletes with 204 and no body a question that belongs to no quiz and has no recorded answer', async () => {
        const { request, outside } = await startWithAQuizOfTenOfElevenQuestions()

        const deleted = await request('DELETE', '/api/v1/questions/' + outside)
        const gone = await request('GET', '/api/v1/questions/' + outside)

        expect([deleted.status, await deleted.text()]).toEqual([204, ''])
        expect(gone.status).toBe(404)
    }, TEST_TIMEOUT_MS)

    it('US-005/CA-44a refuses with 409 QUESTION_IN_GAME to delete a question outside every quiz that has a recorded answer, keeps it, and deletes it once its game is deleted', async () => {
        const { request, outside, quizId } = await startWithAQuizOfTenOfElevenQuestions()
        const game = await (await request('POST', '/api/v1/games', { quiz_id: quizId, participants: ['Alice', 'Bob'] })).json() as { id: string }
        playQuestion(game.id, outside)

        const refused = await request('DELETE', '/api/v1/questions/' + outside)
        const kept = await request('GET', '/api/v1/questions/' + outside)
        await request('DELETE', '/api/v1/games/' + game.id)
        const deleted = await request('DELETE', '/api/v1/questions/' + outside)

        expect(await errorOf(refused)).toEqual([409, { status: 409, error: 'QUESTION_IN_GAME', message: 'Cannot delete this question: it was played in a game.' }])
        expect(kept.status).toBe(200)
        expect(deleted.status).toBe(204)
    }, TEST_TIMEOUT_MS)

    it('US-008/CA-27 and US-005/CA-44a lets a question retired from its quiz by an update be deleted when it was not played, and refuses with QUESTION_IN_GAME when it was', async () => {
        const { port, token } = await startHubForAdmin({})
        const request = requestAs(port, token)
        const ids = await createQuestions(request, Array<QuestionType>(12).fill('MCQ'), 30)
        const quiz = await (await request('POST', '/api/v1/quizzes', { name: 'Culture générale', question_ids: ids.slice(0, 10) })).json() as { id: string }
        const game = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Alice', 'Bob'] })).json() as { id: string }
        playQuestion(game.id, ids[0] ?? '')

        const updated = await request('PUT', '/api/v1/quizzes/' + quiz.id, { name: 'Culture générale', question_ids: [...ids.slice(2, 10), ...ids.slice(10)] })
        const playedRefused = await request('DELETE', '/api/v1/questions/' + ids[0])
        const unplayedDeleted = await request('DELETE', '/api/v1/questions/' + ids[1])
        const stillInQuiz = await request('DELETE', '/api/v1/questions/' + ids[2])

        expect(updated.status).toBe(200)
        expect(await errorOf(playedRefused)).toEqual([409, { status: 409, error: 'QUESTION_IN_GAME', message: 'Cannot delete this question: it was played in a game.' }])
        expect(unplayedDeleted.status).toBe(204)
        expect((await stillInQuiz.json() as { error: string }).error).toBe('QUESTION_IN_QUIZ')
    }, TEST_TIMEOUT_MS)

    it('US-008/CA-43 judges QUESTION_IN_QUIZ before QUESTION_IN_GAME, and NOT_FOUND before both', async () => {
        const { request, inQuiz, quizId } = await startWithAQuizOfTenOfElevenQuestions()
        const game = await (await request('POST', '/api/v1/games', { quiz_id: quizId, participants: ['Alice', 'Bob'] })).json() as { id: string }
        playQuestion(game.id, inQuiz)

        const playedAndInQuiz = await request('DELETE', '/api/v1/questions/' + inQuiz)
        const unknown = await request('DELETE', '/api/v1/questions/018e4f5a-0000-0000-0000-000000000000')

        expect([playedAndInQuiz.status, (await playedAndInQuiz.json() as { error: string }).error]).toEqual([409, 'QUESTION_IN_QUIZ'])
        expect([unknown.status, (await unknown.json() as { error: string }).error]).toEqual([404, 'NOT_FOUND'])
    }, TEST_TIMEOUT_MS)
})

// US-010/CA-1, CA-6, CA-7, CA-19, CA-20, CA-59, CA-60 and CA-65 to CA-68 on the real process: index.ts wires the game route to the real service and repositories of the hub (the same
// database as the quizzes). The rules are proved by the tests of src/games/; here the hub is seeded, the administrator logs in, a quiz is
// created from questions created by the real API, then a game is created for it and a second one is refused while the first is active; the game created is read back by its id; buzzers connect to the WebSocket of the hub, then the game is started and takes them in the order of their connection (the registry of the WebSocket route and the one the game reads are the same).
describe('hub games (US-010, US-011)', () => {
    const ADMIN = { username: 'admin', password: 'an-admin-password-1' }

    async function startSeededHub(overrides: Record<string, string | undefined> = {}): Promise<number> {
        const databasePath = join(workDirectory, 'hub.db')
        seedAccounts(databasePath)
        const { port } = await startHubOnFreePort({ SQLITE_DB_PATH: databasePath, ...overrides })
        return port
    }

    async function loginAs(port: number, credentials: { username: string, password: string }): Promise<string> {
        const login = await fetch('http://127.0.0.1:' + port + '/api/v1/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(credentials) })
        return (await login.json() as { token: string }).token
    }

    async function startSeededHubAsAdmin(): Promise<HubRequest> {
        const port = await startSeededHub()
        return requestAs(port, await loginAs(port, ADMIN))
    }

    async function createQuizOfQuestions(request: HubRequest, questionIds: string[]): Promise<{ id: string }> {
        return await (await request('POST', '/api/v1/quizzes', { name: 'Culture générale', question_ids: questionIds })).json() as { id: string }
    }

    async function createQuizOf(request: HubRequest, type: QuestionType = 'SPEED', timeLimit = 30): Promise<{ id: string }> {
        return await createQuizOfQuestions(request, await createTenQuestions(request, type, timeLimit))
    }

    it('US-010/CA-1, CA-6 and CA-7 creates a game for a quiz of the hub, then refuses a second game and a game for an unknown quiz', async () => {
        const request = await startSeededHubAsAdmin()
        const quiz = await createQuizOf(request)

        const created = await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Alice', 'Bob'] })
        const second = await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Charlie'] })
        const unknownQuiz = await request('POST', '/api/v1/games', { quiz_id: '018e4f5a-0000-0000-0000-000000000000', participants: ['Charlie'] })

        expect([created.status, await created.json()]).toEqual([201, {
            id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/) as unknown,
            quiz_id: quiz.id, status: 'PENDING', created_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) as unknown, last_updated_at: null,
            participants: [{ order: 1, name: 'Alice' }, { order: 2, name: 'Bob' }]
        }])
        expect([second.status, await second.json()]).toEqual([409, { status: 409, error: 'ACTIVE_GAME_EXISTS', message: 'A game is already active. Delete it before creating a new one.' }])
        expect([unknownQuiz.status, (await unknownQuiz.json() as { error: string }).error]).toEqual([404, 'QUIZ_NOT_FOUND'])
    }, TEST_TIMEOUT_MS)

    it('US-010/CA-19 and CA-20 reads the game it created by its id, and answers 404 for an id that is not the id of a game', async () => {
        const request = await startSeededHubAsAdmin()
        const quiz = await createQuizOf(request)
        const created = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Zoé', 'Alice'] })).json() as { id: string }

        const read = await request('GET', '/api/v1/games/' + created.id)
        const unknown = await request('GET', '/api/v1/games/018e4f5a-0000-0000-0000-000000000000')

        expect([read.status, await read.json()]).toEqual([200, created])
        expect([unknown.status, await unknown.json()]).toEqual([404, { status: 404, error: 'NOT_FOUND', message: 'The requested game was not found.' }])
    }, TEST_TIMEOUT_MS)

    it('US-010/CA-47 and CA-49 deletes the game of the hub, answers 404 to a game that is gone, and lets a new game be created', async () => {
        const request = await startSeededHubAsAdmin()
        const quiz = await createQuizOf(request)
        const created = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Alice', 'Bob'] })).json() as { id: string }

        const deleted = await request('DELETE', '/api/v1/games/' + created.id)
        const deletedAgain = await request('DELETE', '/api/v1/games/' + created.id)
        const read = await request('GET', '/api/v1/games/' + created.id)
        const recreated = await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Charlie'] })

        expect([deleted.status, await deleted.text()]).toEqual([204, ''])
        expect([deletedAgain.status, await deletedAgain.json()]).toEqual([404, { status: 404, error: 'NOT_FOUND', message: 'The requested game was not found.' }])
        expect(read.status).toBe(404)
        expect(recreated.status).toBe(201)
    }, TEST_TIMEOUT_MS)

    it('US-010/CA-15 to CA-18c lists the games of the hub, the most recent first, by pages, and answers 200 with an empty page when there is none', async () => {
        const port = await startSeededHub()
        const request = requestAs(port, await loginAs(port, ADMIN))
        const quiz = await createQuizOf(request)
        const empty = await request('GET', '/api/v1/games')
        const older = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Alice', 'Bob'] })).json() as { id: string }
        // One active game at a time (CA-7): the first game is finished, as a later session will leave it, to let a second one be created.
        const database = new Database(join(workDirectory, 'hub.db'))
        database.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'COMPLETED' WHERE GAM_ID = ?").run(older.id)
        database.close()
        const newer = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Zoé'] })).json() as { id: string }

        const all = await request('GET', '/api/v1/games')
        const secondPage = await request('GET', '/api/v1/games?page=2&limit=1')
        const tooMany = await request('GET', '/api/v1/games?limit=101')
        const pageZero = await request('GET', '/api/v1/games?page=0')

        expect([empty.status, await empty.json()]).toEqual([200, { data: [], page: 1, limit: 20, total: 0, total_pages: 0 }])
        expect([all.status, await all.json()]).toEqual([200, {
            data: [expect.objectContaining({ id: newer.id, status: 'PENDING' }), expect.objectContaining({ id: older.id, status: 'COMPLETED' })] as unknown[], page: 1, limit: 20, total: 2, total_pages: 1
        }])
        expect([secondPage.status, await secondPage.json()]).toEqual([200, { data: [expect.objectContaining({ id: older.id })] as unknown[], page: 2, limit: 1, total: 2, total_pages: 2 }])
        expect([tooMany.status, (await tooMany.json() as { error: string }).error]).toEqual([400, 'INVALID_PAGINATION'])
        expect([pageZero.status, (await pageZero.json() as { error: string }).error]).toEqual([400, 'INVALID_PAGINATION'])
    }, TEST_TIMEOUT_MS)

    it('US-010/CA-53 and CA-56 answers 401 to the list without a token, and 405 with Allow: GET, POST to a PUT on the games', async () => {
        const port = await startSeededHub()
        const request = requestAs(port, await loginAs(port, ADMIN))

        const withoutToken = await fetch('http://127.0.0.1:' + port + '/api/v1/games')
        const put = await request('PUT', '/api/v1/games')

        expect([withoutToken.status, (await withoutToken.json() as { error: string }).error]).toEqual([401, 'UNAUTHORIZED'])
        expect([put.status, put.headers.get('Allow')]).toEqual([405, 'GET, POST'])
    }, TEST_TIMEOUT_MS)

    // A client connected as the hub's WebSocket route sees it: the authentication is the first message, the answer says it is registered.
    async function connectAs(port: number, credentials: { username: string, password: string }): Promise<WebSocket> {
        const token = await loginAs(port, credentials)
        const socket = new WebSocket('ws://127.0.0.1:' + port + '/ws')
        await new Promise<void>((done, fail) => {
            socket.once('error', fail)
            socket.once('message', () => done())
            socket.once('open', () => socket.send(JSON.stringify({ type: 'auth', token })))
        })
        return socket
    }

    // A buzzer that connects while a game is in progress is pushed game_resumed (US-019/CA-17): it listens from its very first message.
    async function connectBuzzerDuringGame(port: number, username: string, number: number): Promise<Inbox> {
        return await connectListening(port, { username, password: `a-buzzer-password-${number}` }, 'game_resumed')
    }

    async function connectBuzzer(port: number, username: string, number: number): Promise<WebSocket> {
        return await connectAs(port, { username, password: `a-buzzer-password-${number}` })
    }

    it('US-010/CA-59, CA-60 and CA-65 to CA-68 starts the game and assigns the buzzers connected to its participants in the order of their connection', async () => {
        const port = await startSeededHub()
        const request = requestAs(port, await loginAs(port, ADMIN))
        const quiz = await createQuizOf(request)
        const created = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Alice', 'Bob', 'Charlie'] })).json() as { id: string }
        const buzzers = [await connectBuzzer(port, 'quiz_buzzer_03', 3), await connectBuzzer(port, 'quiz_buzzer_01', 1)]
        try {
            const started = await request('POST', '/api/v1/games/' + created.id + '/start')
            const again = await request('POST', '/api/v1/games/' + created.id + '/start')
            const read = await request('GET', '/api/v1/games/' + created.id)

            expect([started.status, await started.json()]).toEqual([200, {
                ...created, status: 'OPEN', last_updated_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) as unknown,
                participants: [
                    { order: 1, name: 'Alice', buzzer_username: 'quiz_buzzer_03' }, { order: 2, name: 'Bob', buzzer_username: 'quiz_buzzer_01' }, { order: 3, name: 'Charlie', buzzer_username: null }
                ]
            }])
            expect([again.status, (await again.json() as { error: string }).error]).toEqual([422, 'INVALID_TRANSITION'])
            expect((await read.json() as { participants: object[] }).participants).toEqual([{ order: 1, name: 'Alice' }, { order: 2, name: 'Bob' }, { order: 3, name: 'Charlie' }])
        } finally {
            buzzers.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    // US-009/CA-12 and CA-16 (decision #122) on the real process: the ten accounts of buzzers of the seed fill the cap of ten,
    // and the admin, the eleventh connection, is still accepted.
    it('US-009/CA-12 and CA-16 accepts the admin when ten buzzers are connected', async () => {
        const port = await startSeededHub()
        const buzzers: WebSocket[] = []
        try {
            for (let number = 1; number <= 10; number++) buzzers.push(await connectBuzzer(port, 'quiz_buzzer_' + String(number).padStart(2, '0'), number))
            const token = await loginAs(port, ADMIN)
            const admin = new WebSocket('ws://127.0.0.1:' + port + '/ws')
            buzzers.push(admin)
            const answer = await new Promise<{ type: string, role: string }>((done, fail) => {
                admin.once('error', fail)
                admin.once('close', code => fail(new Error('The admin was closed with code ' + code)))
                admin.once('message', data => done(JSON.parse(rawDataToString(data)) as { type: string, role: string }))
                admin.once('open', () => admin.send(JSON.stringify({ type: 'auth', token })))
            })
            expect(answer).toMatchObject({ type: 'auth_success', role: 'admin' })
        } finally {
            buzzers.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    // A connected socket with what it receives from now on, the notices of the registry and the announcement of the start (US-010/CA-69, and its sound GAME_START, US-018/CA-7, proved on the assembled hub) left out.
    interface Inbox { socket: WebSocket, messages: { type: string }[] }

    function listenTo(socket: WebSocket): Inbox {
        const inbox: Inbox = { socket, messages: [] }
        socket.on('message', data => {
            const message = JSON.parse(rawDataToString(data)) as { type: string, sound_id?: string }
            const isStartSound = message.type === 'play_system_sound' && message.sound_id === 'GAME_START'
            if (!['buzzer_connected', 'buzzer_disconnected', 'game_started'].includes(message.type) && !isStartSound) inbox.messages.push(message)
        })
        return inbox
    }

    // The hub handles the messages of a socket in order: once its game_state_sync is back, everything it sent before to that socket is in the inbox.
    async function drain(inbox: Inbox): Promise<object[]> {
        inbox.socket.send(JSON.stringify({ type: 'request_game_state' }))
        await vi.waitFor(() => expect(inbox.messages.some(message => message.type === 'game_state_sync')).toBe(true), { timeout: 10_000 })
        return inbox.messages.splice(0).filter(message => message.type !== 'game_state_sync')
    }

    // What the hub pushes to a client that authenticates while a game is in progress: game_state_sync to the admin (US-019/CA-11), game_resumed to a buzzer (US-019/CA-17).
    // It is taken out of the inbox, so that the state which answers a request is the only one that drain waits for. The inbox listens before the authentication
    // (connectListening): a socket that starts listening after auth_success can miss the push, which follows it in the same chunk of data.
    async function takePushed(inbox: Inbox, type: string): Promise<Inbox> {
        await vi.waitFor(() => expect(inbox.messages.some(message => message.type === type)).toBe(true), { timeout: 10_000 })
        inbox.messages = inbox.messages.filter(message => message.type !== type)
        return inbox
    }

    const INVALID_STATE = { type: 'error', code: 'INVALID_STATE', message: 'This action is not allowed in the current game state.' }
    const FIRST_QUESTION_TITLE = { type: 'question_title', question_index: 0, question_type: 'MCQ', title: 'Quelle est la capitale numéro 1', time_limit: 30 }

    it('US-011/CA-2 and CA-4 to CA-7 announces the title of the first question to the buzzers and to the admin once the game is OPEN, and refuses it before the start and after the announcement', async () => {
        const port = await startSeededHub()
        const request = requestAs(port, await loginAs(port, ADMIN))
        const quiz = await createQuizOf(request, 'MCQ')
        const created = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Alice', 'Bob'] })).json() as { id: string }
        const buzzers = [listenTo(await connectBuzzer(port, 'quiz_buzzer_01', 1)), listenTo(await connectBuzzer(port, 'quiz_buzzer_02', 2))]
        const admin = listenTo(await connectAs(port, ADMIN))
        const sockets = [admin, ...buzzers].map(inbox => inbox.socket)
        try {
            admin.socket.send(JSON.stringify({ type: 'trigger_title' }))
            const beforeStart = [await drain(admin), ...await Promise.all(buzzers.map(drain))]
            await request('POST', '/api/v1/games/' + created.id + '/start')
            admin.socket.send(JSON.stringify({ type: 'trigger_title' }))
            const announced = [await drain(admin), ...await Promise.all(buzzers.map(drain))]
            const read = await request('GET', '/api/v1/games/' + created.id)
            admin.socket.send(JSON.stringify({ type: 'trigger_title' }))
            const afterAnnouncement = [await drain(admin), ...await Promise.all(buzzers.map(drain))]

            expect(beforeStart).toEqual([[INVALID_STATE], [], []])
            expect(announced).toEqual([[FIRST_QUESTION_TITLE], [FIRST_QUESTION_TITLE], [FIRST_QUESTION_TITLE]])
            expect((await read.json() as { status: string }).status).toBe('QUESTION_TITLE')
            expect(afterAnnouncement).toEqual([[INVALID_STATE], [], []])
        } finally {
            sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    // US-016/CA-41 to CA-43 and CA-50 to CA-52 on the real process: index.ts gives the WebSocket route the base of the URL read from SERVER_BASE_URL, or the address
    // of the startup, and the pilot the media of the question; a buzzer then reads the file at the URL announced with its own token (CA-31).
    it.each([
        ['absent, on a machine without a non-loopback IPv4 interface', LOOPBACK_ONLY_NETWORK, (port: number) => 'http://localhost:' + port],
        ['set', { SERVER_BASE_URL: 'http://quiz.local:4000' }, () => 'http://quiz.local:4000']
    ])('US-016/CA-41 to CA-43 and CA-50 to CA-52 announces the image and the sound of the question to come to the buzzers and to the admin, as often as asked, then its title, when SERVER_BASE_URL is %s', async (_case, overrides, baseOf) => {
        const port = await startSeededHub(overrides)
        const token = await loginAs(port, ADMIN)
        const request = requestAs(port, token)
        const ids = await createTenQuestions(request, 'MCQ')
        const quiz = await createQuizOfQuestions(request, ids)
        await uploadAs(port, token, ids[0] ?? '', 'image', JPEG, 'image/jpeg')
        await uploadAs(port, token, ids[0] ?? '', 'audio', WAV, 'audio/wav')
        const created = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Alice', 'Bob'] })).json() as { id: string }
        const buzzers = [listenTo(await connectBuzzer(port, 'quiz_buzzer_01', 1)), listenTo(await connectBuzzer(port, 'quiz_buzzer_02', 2))]
        const admin = listenTo(await connectAs(port, ADMIN))
        const path = '/uploads/questions/' + ids[0] + '-image.jpg'
        try {
            await request('POST', '/api/v1/games/' + created.id + '/start')
            admin.socket.send(JSON.stringify({ type: 'trigger_media', media: 'image' }))
            admin.socket.send(JSON.stringify({ type: 'trigger_media', media: 'image' }))
            admin.socket.send(JSON.stringify({ type: 'trigger_media', media: 'sound' }))
            const announced = [await drain(admin), ...await Promise.all(buzzers.map(drain))]
            const status = (await (await request('GET', '/api/v1/games/' + created.id)).json() as { status: string }).status
            admin.socket.send(JSON.stringify({ type: 'trigger_title' }))
            const titled = [await drain(admin), ...await Promise.all(buzzers.map(drain))]
            const file = await fetch('http://127.0.0.1:' + port + path, { headers: { Authorization: 'Bearer ' + await loginAs(port, { username: 'quiz_buzzer_01', password: 'a-buzzer-password-1' }) } })

            const image = { type: 'question_media', question_index: 0, media: 'image', url: baseOf(port) + path }
            const sound = { type: 'question_media', question_index: 0, media: 'sound', url: baseOf(port) + '/uploads/questions/' + ids[0] + '-audio.wav' }
            expect(announced).toEqual([[image, image, sound], [image, image, sound], [image, image, sound]])
            expect(status).toBe('OPEN')
            expect(titled).toEqual([[FIRST_QUESTION_TITLE], [FIRST_QUESTION_TITLE], [FIRST_QUESTION_TITLE]])
            expect([file.status, file.headers.get('content-type'), Buffer.from(await file.arrayBuffer()).equals(JPEG)]).toEqual([200, 'image/jpeg', true])
            const hub = hubs.at(-1) as Hub
            await vi.waitFor(() => expect(loggedEvents(hub, 'QUESTION_MEDIA_SENT')).toHaveLength(3))
            expect(loggedEvents(hub, 'QUESTION_MEDIA_SENT').map(({ level, question_index, media, targets_reached }) => ({ level, question_index, media, targets_reached }))).toEqual([
                { level: 30, question_index: 0, media: 'image', targets_reached: 2 }, { level: 30, question_index: 0, media: 'image', targets_reached: 2 },
                { level: 30, question_index: 0, media: 'sound', targets_reached: 2 }
            ])
        } finally {
            [admin, ...buzzers].forEach(inbox => inbox.socket.close())
        }
    }, TEST_TIMEOUT_MS)

    const FIRST_QUESTION_CHOICES = {
        type: 'question_choices', question_index: 0, choices: ['Paris', 'Lyon', 'Nice', 'Lille'], time_limit: 5,
        started_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) as unknown
    }
    const TIMER_END = { type: 'timer_end' }
    // The sound that a buzzer is told to play after the message of an event, on the same connection (US-018).
    const playSound = (soundId: string) => ({ type: 'play_system_sound', sound_id: soundId })
    const withResultSound = <Result extends { correct: boolean }>(result: Result) => [result, playSound(result.correct ? 'CORRECT_ANSWER' : 'WRONG_ANSWER')]

    it('US-011/CA-2, CA-9, CA-10, CA-12 and CA-13 reveals the choices of the question to the buzzers and to the admin once the title is announced, then sends timer_end to them when the time limit is over, and refuses the choices before the title and after them', async () => {
        const port = await startSeededHub()
        const request = requestAs(port, await loginAs(port, ADMIN))
        const quiz = await createQuizOf(request, 'MCQ', 5)
        const created = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Alice', 'Bob'] })).json() as { id: string }
        const buzzers = [listenTo(await connectBuzzer(port, 'quiz_buzzer_01', 1)), listenTo(await connectBuzzer(port, 'quiz_buzzer_02', 2))]
        const admin = listenTo(await connectAs(port, ADMIN))
        const inboxes = [admin, ...buzzers]
        const statusOfGame = async () => (await (await request('GET', '/api/v1/games/' + created.id)).json() as { status: string }).status
        const sendFromAdmin = async (type: string) => {
            admin.socket.send(JSON.stringify({ type }))
            return [await drain(admin), ...await Promise.all(buzzers.map(drain))]
        }
        try {
            await request('POST', '/api/v1/games/' + created.id + '/start')
            const beforeTitle = await sendFromAdmin('trigger_choices')
            await sendFromAdmin('trigger_title')
            const revealed = await sendFromAdmin('trigger_choices')
            const whileOpen = await statusOfGame()
            const afterChoices = await sendFromAdmin('trigger_choices')
            await vi.waitFor(() => expect(inboxes.map(inbox => inbox.messages.some(message => message.type === 'timer_end'))).toEqual([true, true, true]), { timeout: 10_000 })
            const expired = [await drain(admin), ...await Promise.all(buzzers.map(drain))]

            expect(beforeTitle).toEqual([[INVALID_STATE], [], []])
            expect(revealed).toEqual([[FIRST_QUESTION_CHOICES], [FIRST_QUESTION_CHOICES], [FIRST_QUESTION_CHOICES]])
            expect(whileOpen).toBe('QUESTION_OPEN')
            expect(afterChoices).toEqual([[INVALID_STATE], [], []])
            expect(expired).toEqual([[TIMER_END], [TIMER_END, playSound('TIMER_END')], [TIMER_END, playSound('TIMER_END')]])
            expect(await statusOfGame()).toBe('QUESTION_OPEN')
        } finally {
            inboxes.forEach(inbox => inbox.socket.close())
        }
    }, TEST_TIMEOUT_MS)

    async function createGameOfQuiz(request: HubRequest, participants: string[], timeLimit: number, type: QuestionType): Promise<{ id: string }> {
        const quiz = await createQuizOf(request, type, timeLimit)
        return await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants })).json() as { id: string }
    }

    const ANSWER_RECEIVED = { type: 'answer_received' }
    const FIRST_PLAYER_ANSWERED = { type: 'player_answered', participant_order: 1, participant_name: 'Alice', answer: 'B', time_ms: expect.any(Number) as unknown }

    interface LoggedEvent { event: string, level: number, [field: string]: unknown }

    function parseLogLine(line: string): LoggedEvent[] {
        try { return [JSON.parse(line) as LoggedEvent] } catch { return [] }
    }

    // The events of a name that the hub logged on its standard output as JSON (pino), the answers ignored by default; the startup messages are text and left out.
    function loggedEvents(hub: Hub, event = 'GAME_ANSWER_IGNORED'): LoggedEvent[] {
        return hub.standardOutput().split('\n').flatMap(parseLogLine).filter(entry => entry.event === event)
    }

    it('US-011/CA-14 to CA-16 and CA-18 to CA-22 acknowledges the answer of a buzzer to that buzzer alone and tells the admin who answered what, and ignores with a warning the answers given too early, twice, with another value than A to D, by a buzzer without participant, or after the timer', async () => {
        const { request, created, everyone, sockets, sendFrom } = await seatAliceAndBob(5)
        const { admin, alice, bob, late } = everyone
        const inboxes = Object.values(everyone)
        const answer = (value: unknown) => ({ type: 'answer', value })
        const nothing = [[], [], [], []]
        try {
            await sendFrom(admin, { type: 'trigger_title' })
            const beforeChoices = await sendFrom(alice, answer('A'))
            await sendFrom(admin, { type: 'trigger_choices' })
            const accepted = await sendFrom(alice, answer('B'))
            const twice = await sendFrom(alice, answer('C'))
            const invalid = await sendFrom(bob, answer('E'))
            const withoutParticipant = await sendFrom(late, answer('A'))
            const fromAdmin = await sendFrom(admin, answer('A'))
            await vi.waitFor(() => expect(inboxes.map(inbox => inbox.messages.some(message => message.type === 'timer_end'))).toEqual([true, true, true, true]), { timeout: 10_000 })
            await Promise.all(inboxes.map(drain))
            const afterTimer = await sendFrom(bob, answer('A'))
            const status = (await (await request('GET', '/api/v1/games/' + created.id)).json() as { status: string }).status

            expect(beforeChoices).toEqual(nothing)
            expect(accepted).toEqual([[FIRST_PLAYER_ANSWERED], [ANSWER_RECEIVED], [], []])
            expect([twice, invalid, withoutParticipant, fromAdmin, afterTimer]).toEqual([nothing, nothing, nothing, nothing, nothing])
            expect(status).toBe('QUESTION_OPEN')
            const hub = hubs.at(-1) as Hub
            await vi.waitFor(() => expect(loggedEvents(hub)).toHaveLength(5))
            expect(loggedEvents(hub).map(({ level, reason, participant_order, game_id }) => ({ level, reason, participant_order, game_id }))).toEqual([
                { level: 40, reason: 'INVALID_STATE', participant_order: null, game_id: created.id },
                { level: 40, reason: 'DUPLICATE_ANSWER', participant_order: 1, game_id: created.id },
                { level: 40, reason: 'INVALID_VALUE', participant_order: 2, game_id: created.id },
                { level: 40, reason: 'UNKNOWN_PARTICIPANT', participant_order: null, game_id: created.id },
                { level: 40, reason: 'TIMER_EXPIRED', participant_order: 2, game_id: created.id }
            ])
        } finally {
            sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    const ALL_ANSWERED = { type: 'all_answered' }

    // Alice and Bob have the buzzers 1 and 2 and the game is started; a third buzzer, without participant, connects after the start, then the admin.
    // sendFrom answers what each of admin, Alice, Bob and the third buzzer received. The sender is drained first: once its game_state_sync is back, the hub has handled its message, so every other client is drained after it.
    async function seatAliceAndBob(timeLimit: number, participants = ['Alice', 'Bob'], type: QuestionType = 'MCQ') {
        const port = await startSeededHub()
        const request = requestAs(port, await loginAs(port, ADMIN))
        const created = await createGameOfQuiz(request, participants, timeLimit, type)
        const [alice, bob] = [listenTo(await connectBuzzer(port, 'quiz_buzzer_01', 1)), listenTo(await connectBuzzer(port, 'quiz_buzzer_02', 2))]
        await request('POST', '/api/v1/games/' + created.id + '/start')
        const late = await connectBuzzerDuringGame(port, 'quiz_buzzer_03', 3)
        const admin = await connectListening(port, ADMIN)
        const everyone = { admin, alice, bob, late }
        const sendFrom = async (sender: Inbox, message: object) => {
            sender.socket.send(JSON.stringify(message))
            const senderMessages = await drain(sender)
            return await Promise.all(Object.values(everyone).map(async inbox => inbox === sender ? senderMessages : await drain(inbox)))
        }
        return { port, request, created, everyone, sockets: Object.values(everyone).map(inbox => inbox.socket), sendFrom }
    }

    // The choices of the first question are revealed.
    async function openFirstQuestion(timeLimit = 30, participants = ['Alice', 'Bob']) {
        const table = await seatAliceAndBob(timeLimit, participants)
        await table.sendFrom(table.everyone.admin, { type: 'trigger_title' })
        await table.sendFrom(table.everyone.admin, { type: 'trigger_choices' })
        return table
    }

    it('US-011/CA-17 tells the admin alone, once, that every required player has answered when the last buzzer connected answers, a buzzer without participant not being waited for', async () => {
        const { everyone, sockets, sendFrom } = await openFirstQuestion()
        const { alice, bob } = everyone
        try {
            const afterAlice = await sendFrom(alice, { type: 'answer', value: 'B' })
            const afterBob = await sendFrom(bob, { type: 'answer', value: 'C' })

            expect(afterAlice).toEqual([[FIRST_PLAYER_ANSWERED], [ANSWER_RECEIVED], [], []])
            expect(afterBob).toEqual([
                [{ type: 'player_answered', participant_order: 2, participant_name: 'Bob', answer: 'C', time_ms: expect.any(Number) as unknown }, ALL_ANSWERED],
                [], [ANSWER_RECEIVED], []
            ])
        } finally {
            sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-011/CA-17 tells the admin alone that every required player has answered when the buzzer that had not answered disconnects, and does not tell it again when that buzzer reconnects and answers', async () => {
        const { port, everyone, sockets, sendFrom } = await openFirstQuestion()
        const { admin, alice, bob, late } = everyone
        try {
            const afterAlice = await sendFrom(alice, { type: 'answer', value: 'B' })
            bob.socket.close()
            await vi.waitFor(() => expect(admin.messages.map(message => message.type)).toContain('all_answered'))
            const afterBobLeft = [await drain(admin), await drain(alice), await drain(late)]
            const returning = await connectBuzzerDuringGame(port, 'quiz_buzzer_02', 2)
            sockets.push(returning.socket)
            const afterBobReturned = [await drain(admin), await drain(alice), (await drain(returning)).map(message => (message as { type: string }).type), await drain(late)]
            returning.socket.send(JSON.stringify({ type: 'answer', value: 'D' }))
            const afterBobAnswered = [await drain(returning), await drain(admin), await drain(alice), await drain(late)]

            expect(afterAlice).toEqual([[FIRST_PLAYER_ANSWERED], [ANSWER_RECEIVED], [], []])
            expect(afterBobLeft).toEqual([[ALL_ANSWERED], [], []])
            expect(afterBobReturned).toEqual([[], [], ['question_title', 'question_choices'], []])
            expect(afterBobAnswered).toEqual([
                [ANSWER_RECEIVED],
                [{ type: 'player_answered', participant_order: 2, participant_name: 'Bob', answer: 'D', time_ms: expect.any(Number) as unknown }],
                [], []
            ])
        } finally {
            sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    // The client of the credentials, listening from its very first message: the answer to its authentication and what follows it are not lost to a listener set up late.
    // What the hub pushes to it while a game is in progress (the type given) is taken out of its inbox.
    async function connectListening(port: number, credentials: { username: string, password: string }, pushed = 'game_state_sync'): Promise<Inbox> {
        const token = await loginAs(port, credentials)
        const socket = new WebSocket('ws://127.0.0.1:' + port + '/ws')
        const inbox = listenTo(socket)
        await new Promise<void>((done, fail) => {
            socket.once('error', fail)
            socket.on('message', data => { if ((JSON.parse(rawDataToString(data)) as { type: string }).type === 'auth_success') done() })
            socket.once('open', () => socket.send(JSON.stringify({ type: 'auth', token })))
        })
        inbox.messages = inbox.messages.filter(message => message.type !== 'auth_success')
        return await takePushed(inbox, pushed)
    }

    // Resolves once the hub told the admin that a buzzer left: the hub has then handled the closing, evaluation of the answers included.
    function waitForBuzzerToLeave(admin: Inbox): Promise<void> {
        return new Promise(done => admin.socket.on('message', data => { if ((JSON.parse(rawDataToString(data)) as { type: string }).type === 'buzzer_disconnected') done() }))
    }

    const closed = (socket: WebSocket) => new Promise(done => socket.once('close', done))
    const answerOf = (value: string) => JSON.stringify({ type: 'answer', value })

    it('US-011/CA-17 tells the admin who authenticates after every required player has answered, once, and not again when a buzzer or the admin reconnects', async () => {
        const { port, request, created, everyone, sockets } = await openFirstQuestion()
        const { admin, alice, bob, late } = everyone
        try {
            admin.socket.close()
            await closed(admin.socket)
            await request('GET', '/api/v1/games/' + created.id)
            alice.socket.send(answerOf('A'))
            bob.socket.send(answerOf('B'))
            const whileNoAdmin = [await drain(alice), await drain(bob), await drain(late)]
            const arriving = await connectListening(port, ADMIN)
            sockets.push(arriving.socket)
            const onArrival = await drain(arriving)
            const bobLeft = waitForBuzzerToLeave(arriving)
            bob.socket.close()
            await bobLeft
            sockets.push(await connectBuzzer(port, 'quiz_buzzer_02', 2))
            const afterBuzzerReturned = await drain(arriving)
            arriving.socket.close()
            await closed(arriving.socket)
            const returning = await connectListening(port, ADMIN)
            sockets.push(returning.socket)

            expect(whileNoAdmin).toEqual([[ANSWER_RECEIVED], [ANSWER_RECEIVED], []])
            expect(onArrival).toEqual([ALL_ANSWERED])
            expect(afterBuzzerReturned).toEqual([])
            expect(await drain(returning)).toEqual([])
        } finally {
            sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-011/CA-17 and CA-21 tells the admin nothing when the buzzer that had not answered disconnects after timer_end', async () => {
        const { everyone, sockets, sendFrom } = await openFirstQuestion(5)
        const { admin, alice, bob } = everyone
        try {
            await sendFrom(alice, { type: 'answer', value: 'A' })
            await vi.waitFor(() => expect(admin.messages.some(message => message.type === 'timer_end')).toBe(true), { timeout: 10_000 })
            const bobLeft = waitForBuzzerToLeave(admin)
            bob.socket.close()
            await bobLeft

            expect(await drain(admin)).toEqual([TIMER_END])
        } finally {
            sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    const ANSWERS_PENDING = { type: 'error', code: 'ANSWERS_PENDING', message: 'Some players have not answered yet.' }
    const NOTHING = [[], [], [], []]

    // The result of a participant as its buzzer receives it: the correct answer of the questions of the hub is the first proposition, A.
    const resultOf = (playerAnswer: string | null, points: number, cumulativeScore: number) =>
        ({ type: 'question_result', correct_answer: 'A', player_answer: playerAnswer, correct: points > 0, points_earned: points, cumulative_score: cumulativeScore })
    const summaryOf = (results: object[], ranking: object[]) => ({ type: 'question_result_summary', correct_answer: 'A', results, ranking })
    const timed = (fields: object) => ({ time_ms: expect.any(Number) as unknown, ...fields })

    // What the hub saved for the questions of the game, by participant: the rows of T_GAME_ANSWER_GAA read from the database file of the hub.
    function savedAnswers(): object[] {
        const database = new Database(join(workDirectory, 'hub.db'), { readonly: true })
        try {
            return database.prepare(`SELECT GAA_GAME_ID AS game_id, GAA_QUESTION_ID AS question_id, GAA_PARTICIPANT_ORDER AS participant_order, GAA_ANSWER AS answer,
                GAA_TIME_MS AS time_ms, GAA_POINTS_EARNED AS points_earned, GAA_CUMULATIVE_SCORE AS cumulative_score, GAA_CREATED_AT AS created_at
                FROM T_GAME_ANSWER_GAA ORDER BY GAA_PARTICIPANT_ORDER`).all() as object[]
        } finally {
            database.close()
        }
    }

    // The question and the date the hub stored for the game, to compare with what it saved for the participants.
    function firstQuestionAndCloseDate(gameId: string): { question_id: string, closed_at: string } {
        const database = new Database(join(workDirectory, 'hub.db'), { readonly: true })
        try {
            const question = database.prepare("SELECT QST_ID FROM T_QUESTION_QST WHERE QST_TITLE = 'Quelle est la capitale numéro 1'").pluck().get() as string
            const closedAt = database.prepare('SELECT GAM_LAST_UPDATED_AT FROM T_GAME_GAM WHERE GAM_ID = ?').pluck().get(gameId) as string
            return { question_id: question, closed_at: closedAt }
        } finally {
            database.close()
        }
    }

    const statusOf = async (request: HubRequest, gameId: string) => (await (await request('GET', '/api/v1/games/' + gameId)).json() as { status: string }).status

    it('US-011/CA-23, CA-24, CA-27, CA-33 and CA-34 corrects the question when every required player has answered: one row for each participant, the right answer scored, the one without buzzer saved as absent, the game QUESTION_CLOSED, the result sent to the buzzer of each participant and the summary to the admin alone, and no timer_end afterwards', async () => {
        const { request, created, everyone, sockets, sendFrom } = await openFirstQuestion(5, ['Alice', 'Bob', 'Charlie'])
        const { admin, alice, bob } = everyone
        try {
            await sendFrom(alice, { type: 'answer', value: 'A' })
            const afterLastAnswer = await sendFrom(bob, { type: 'answer', value: 'C' })
            const corrected = await sendFrom(admin, { type: 'trigger_correction' })
            await new Promise(done => setTimeout(done, 5_500))   // absence test: the timer of 5 s, cancelled by the correction, must not fire
            const afterTheTimeLimit = await Promise.all(Object.values(everyone).map(drain))
            const { question_id, closed_at } = firstQuestionAndCloseDate(created.id)

            expect(afterLastAnswer[0]).toEqual([expect.objectContaining({ type: 'player_answered', participant_order: 2 }), ALL_ANSWERED])
            expect(corrected).toEqual([
                [summaryOf([
                    timed({ participant_order: 1, participant_name: 'Alice', answer: 'A', correct: true, points_earned: 10, cumulative_score: 10 }),
                    timed({ participant_order: 2, participant_name: 'Bob', answer: 'C', correct: false, points_earned: 0, cumulative_score: 0 }),
                    { participant_order: 3, participant_name: 'Charlie', answer: null, time_ms: 5000, correct: false, points_earned: 0, cumulative_score: 0 }
                ], [
                    { rank: 1, participant_name: 'Alice', cumulative_score: 10, total_time_ms: expect.any(Number) as unknown },
                    { rank: 2, participant_name: 'Bob', cumulative_score: 0, total_time_ms: expect.any(Number) as unknown },
                    { rank: 3, participant_name: 'Charlie', cumulative_score: 0, total_time_ms: 5000 }
                ])],
                withResultSound(resultOf('A', 10, 10)), withResultSound(resultOf('C', 0, 0)), []
            ])
            expect(afterTheTimeLimit).toEqual(NOTHING)
            expect(await statusOf(request, created.id)).toBe('QUESTION_CLOSED')
            expect(savedAnswers()).toEqual([
                { game_id: created.id, question_id, participant_order: 1, answer: 'A', time_ms: expect.any(Number) as unknown, points_earned: 10, cumulative_score: 10, created_at: closed_at },
                { game_id: created.id, question_id, participant_order: 2, answer: 'C', time_ms: expect.any(Number) as unknown, points_earned: 0, cumulative_score: 0, created_at: closed_at },
                { game_id: created.id, question_id, participant_order: 3, answer: null, time_ms: 5000, points_earned: 0, cumulative_score: 0, created_at: closed_at }
            ])
            const hub = hubs.at(-1) as Hub
            await vi.waitFor(() => expect(loggedEvents(hub, 'GAME_QUESTION_SCORES_SAVED')).toHaveLength(1))
            expect(loggedEvents(hub, 'GAME_QUESTION_SCORES_SAVED').map(({ level, game_id, question_index, participants_count }) => ({ level, game_id, question_index, participants_count })))
                .toEqual([{ level: 30, game_id: created.id, question_index: 0, participants_count: 3 }])
        } finally {
            sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-011/CA-23, CA-28 and CA-29 refuses the correction with INVALID_STATE before the choices and after the correction, and with ANSWERS_PENDING while a required player has not answered, then accepts it when the last one answers', async () => {
        const { request, created, everyone, sockets, sendFrom } = await seatAliceAndBob(30)
        const { admin, alice, bob } = everyone
        try {
            const beforeTitle = await sendFrom(admin, { type: 'trigger_correction' })
            await sendFrom(admin, { type: 'trigger_title' })
            const beforeChoices = await sendFrom(admin, { type: 'trigger_correction' })
            await sendFrom(admin, { type: 'trigger_choices' })
            await sendFrom(alice, { type: 'answer', value: 'A' })
            const whileBobIsMissing = await sendFrom(admin, { type: 'trigger_correction' })
            const statusWhilePending = await statusOf(request, created.id)
            const rowsWhilePending = savedAnswers()
            await sendFrom(bob, { type: 'answer', value: 'B' })
            const corrected = await sendFrom(admin, { type: 'trigger_correction' })
            const again = await sendFrom(admin, { type: 'trigger_correction' })

            expect(beforeTitle).toEqual([[INVALID_STATE], [], [], []])
            expect(beforeChoices).toEqual([[INVALID_STATE], [], [], []])
            expect(whileBobIsMissing).toEqual([[ANSWERS_PENDING], [], [], []])
            expect(statusWhilePending).toBe('QUESTION_OPEN')
            expect(rowsWhilePending).toEqual([])
            expect(corrected).toEqual([
                [expect.objectContaining({ type: 'question_result_summary' })], withResultSound(resultOf('A', 10, 10)), withResultSound(resultOf('B', 0, 0)), []
            ])
            expect(again).toEqual([[INVALID_STATE], [], [], []])
            expect(await statusOf(request, created.id)).toBe('QUESTION_CLOSED')
            expect(savedAnswers()).toEqual([
                expect.objectContaining({ participant_order: 1, answer: 'A', points_earned: 10, cumulative_score: 10 }),
                expect.objectContaining({ participant_order: 2, answer: 'B', points_earned: 0, cumulative_score: 0 })
            ])
        } finally {
            sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-011/CA-23, CA-29 and CA-34 refuses the correction with ANSWERS_PENDING until timer_end, then accepts it and saves the player who never answered with no answer and the time limit as time', async () => {
        const { request, created, everyone, sockets, sendFrom } = await openFirstQuestion(5)
        const { admin, alice } = everyone
        try {
            await sendFrom(alice, { type: 'answer', value: 'A' })
            const beforeTimerEnd = await sendFrom(admin, { type: 'trigger_correction' })
            await vi.waitFor(() => expect(admin.messages.some(message => message.type === 'timer_end')).toBe(true), { timeout: 10_000 })
            await Promise.all(Object.values(everyone).map(drain))
            const afterTimerEnd = await sendFrom(admin, { type: 'trigger_correction' })

            expect(beforeTimerEnd).toEqual([[ANSWERS_PENDING], [], [], []])
            expect(afterTimerEnd).toEqual([
                [expect.objectContaining({ type: 'question_result_summary' })], withResultSound(resultOf('A', 10, 10)), withResultSound(resultOf(null, 0, 0)), []
            ])
            expect(await statusOf(request, created.id)).toBe('QUESTION_CLOSED')
            expect(savedAnswers()).toEqual([
                expect.objectContaining({ participant_order: 1, answer: 'A', points_earned: 10, cumulative_score: 10 }),
                expect.objectContaining({ participant_order: 2, answer: null, time_ms: 5000, points_earned: 0, cumulative_score: 0 })
            ])
        } finally {
            sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    // The game as the hub stored it: the question index and the status, read from its database file.
    function storedGame(gameId: string): { index: number, status: string } {
        const database = new Database(join(workDirectory, 'hub.db'), { readonly: true })
        try {
            return database.prepare('SELECT GAM_CURRENT_QUESTION_INDEX AS "index", GAM_STATUS AS status FROM T_GAME_GAM WHERE GAM_ID = ?').get(gameId) as { index: number, status: string }
        } finally {
            database.close()
        }
    }

    type Table = Awaited<ReturnType<typeof seatAliceAndBob>>

    // The question that is open is played: Alice gives the right answer, A, and Bob a wrong one, B; the admin corrects it, which closes it.
    async function answerAndCorrect({ everyone, sendFrom }: Table): Promise<void> {
        await sendFrom(everyone.alice, { type: 'answer', value: 'A' })
        await sendFrom(everyone.bob, { type: 'answer', value: 'B' })
        await sendFrom(everyone.admin, { type: 'trigger_correction' })
    }

    // Each of the questions is played from its title to its correction, the first from the open game, the next ones after trigger_next_question.
    async function playQuestions(table: Table, count: number): Promise<void> {
        for (let played = 0; played < count; played++) {
            if (played > 0) await table.sendFrom(table.everyone.admin, { type: 'trigger_next_question' })
            await table.sendFrom(table.everyone.admin, { type: 'trigger_title' })
            await table.sendFrom(table.everyone.admin, { type: 'trigger_choices' })
            await answerAndCorrect(table)
        }
    }

    it('US-011/CA-30 and CA-32 opens the second question when the admin asks for the next one after the correction, sends nothing to anyone, refuses it before the correction and again once the second question is announced, and announces the title of the second question', async () => {
        const table = await seatAliceAndBob(5)
        const { admin } = table.everyone
        try {
            await table.sendFrom(admin, { type: 'trigger_title' })
            await table.sendFrom(admin, { type: 'trigger_choices' })
            const whileOpen = await table.sendFrom(admin, { type: 'trigger_next_question' })
            await answerAndCorrect(table)
            const stateBefore = storedGame(table.created.id)
            const moved = await table.sendFrom(admin, { type: 'trigger_next_question' })
            const stateAfter = storedGame(table.created.id)
            const announced = await table.sendFrom(admin, { type: 'trigger_title' })
            const againAfterTitle = await table.sendFrom(admin, { type: 'trigger_next_question' })

            expect(whileOpen).toEqual([[INVALID_STATE], [], [], []])
            expect(stateBefore).toEqual({ index: 0, status: 'QUESTION_CLOSED' })
            expect(moved).toEqual(NOTHING)
            expect(stateAfter).toEqual({ index: 1, status: 'OPEN' })
            expect(announced).toEqual([[{ ...FIRST_QUESTION_TITLE, question_index: 1, title: 'Quelle est la capitale numéro 2', time_limit: 5 }], [expect.objectContaining({ question_index: 1 })], [expect.anything()], [expect.anything()]])
            expect(againAfterTitle).toEqual([[INVALID_STATE], [], [], []])
        } finally {
            table.sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-011/CA-31 completes the game when the admin asks for the next question after the tenth, writes COMPLETED, tells the admin and every buzzer, the one without participant included, the final ranking of the scores saved, and then refuses the next question for lack of an active game', async () => {
        const table = await seatAliceAndBob(5)
        const { admin } = table.everyone
        try {
            await playQuestions(table, 10)
            const stateBefore = storedGame(table.created.id)
            const completed = await table.sendFrom(admin, { type: 'trigger_next_question' })
            const stateAfter = storedGame(table.created.id)
            const again = await table.sendFrom(admin, { type: 'trigger_next_question' })

            const gameCompleted = {
                type: 'game_completed',
                ranking: [
                    { rank: 1, participant_name: 'Alice', cumulative_score: 100, total_time_ms: expect.any(Number) as unknown },
                    { rank: 2, participant_name: 'Bob', cumulative_score: 0, total_time_ms: expect.any(Number) as unknown }
                ]
            }
            expect(stateBefore).toEqual({ index: 9, status: 'QUESTION_CLOSED' })
            expect(completed).toEqual([[gameCompleted], ...[0, 1, 2].map(() => [gameCompleted, playSound('GAME_END')])])
            expect(stateAfter).toEqual({ index: 9, status: 'COMPLETED' })
            expect(again).toEqual([[INVALID_STATE], [], [], []])
        } finally {
            table.sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    const SPEED_QUESTION_OPEN = {
        type: 'question_open', question_index: 0, question_type: 'SPEED', title: 'Quelle est la capitale numéro 1', time_limit: 5,
        started_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) as unknown
    }
    const BUZZ_UNLOCKED = { type: 'buzz_unlocked', remaining_seconds: 5 }
    // The result of a participant of a SPEED question, as its buzzer receives it: the correct answer of the questions of the hub is Paris.
    const speedResultOf = (points: number) => ({ type: 'question_result', correct_answer: 'Paris', correct: false, points_earned: points, cumulative_score: points })
    const SPEED_WITHOUT_WINNER_SUMMARY = {
        type: 'question_result_summary', winner: null, buzzers: [],
        ranking: [{ rank: 1, participant_name: 'Alice', cumulative_score: 0, total_time_ms: 0 }, { rank: 1, participant_name: 'Bob', cumulative_score: 0, total_time_ms: 0 }]
    }
    const SPEED_ALICE_INVALIDATED_SUMMARY = {
        ...SPEED_WITHOUT_WINNER_SUMMARY, buzzers: [{ participant_order: 1, participant_name: 'Alice', status: 'invalidated', time_ms: 5000, points_earned: 0, cumulative_score: 0 }]
    }
    const SPEED_WON_BY_ALICE_SUMMARY = {
        type: 'question_result_summary',
        winner: { participant_order: 1, participant_name: 'Alice', time_ms: expect.any(Number) as unknown, points_earned: 10, cumulative_score: 10 },
        buzzers: [{ participant_order: 1, participant_name: 'Alice', status: 'winner', time_ms: expect.any(Number) as unknown, points_earned: 10, cumulative_score: 10 }],
        ranking: [{ rank: 1, participant_name: 'Alice', cumulative_score: 10, total_time_ms: expect.any(Number) as unknown }, { rank: 2, participant_name: 'Bob', cumulative_score: 0, total_time_ms: 0 }]
    }
    const BUZZ_ACCEPTED = { type: 'buzz_accepted' }
    const ALICE_LOCKED = { type: 'buzz_locked', buzzer_username: 'quiz_buzzer_01', participant_order: 1, participant_name: 'Alice' }

    // The questions of the quiz are all SPEED: Alice and Bob are seated, then the admin opens the first one.
    async function openFirstSpeedQuestion(timeLimit = 30) {
        const table = await seatAliceAndBob(timeLimit, ['Alice', 'Bob'], 'SPEED')
        await table.sendFrom(table.everyone.admin, { type: 'trigger_title' })
        return table
    }

    it('US-012/CA-1, CA-2, CA-4 and CA-5 opens a SPEED question at once on trigger_title: question_open to the admin and to every buzzer, no question_title, the game QUESTION_OPEN, then refuses a second trigger_title', async () => {
        const table = await seatAliceAndBob(5, ['Alice', 'Bob'], 'SPEED')
        const { admin } = table.everyone
        try {
            const opened = await table.sendFrom(admin, { type: 'trigger_title' })
            const state = storedGame(table.created.id)
            const again = await table.sendFrom(admin, { type: 'trigger_title' })

            expect(opened).toEqual([[SPEED_QUESTION_OPEN], [SPEED_QUESTION_OPEN], [SPEED_QUESTION_OPEN], [SPEED_QUESTION_OPEN]])
            expect(state).toEqual({ index: 0, status: 'QUESTION_OPEN' })
            expect(again).toEqual([[INVALID_STATE], [], [], []])
        } finally {
            table.sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-012/CA-14 to CA-18 locks the question on the first buzz of a participant: buzz_accepted to its buzzer, buzz_locked to the admin and to every other buzzer, QUESTION_BUZZED written, and ignores with a warning the buzz of a buzzer without participant, the buzz of a second one, and a buzz before the question is open', async () => {
        const table = await seatAliceAndBob(30, ['Alice', 'Bob'], 'SPEED')
        const { admin, alice, bob, late } = table.everyone
        try {
            const beforeOpen = await table.sendFrom(alice, { type: 'buzz' })
            await table.sendFrom(admin, { type: 'trigger_title' })
            const withoutParticipant = await table.sendFrom(late, { type: 'buzz' })
            const stateBefore = storedGame(table.created.id)
            const locked = await table.sendFrom(alice, { type: 'buzz' })
            const stateAfter = storedGame(table.created.id)
            const second = await table.sendFrom(bob, { type: 'buzz' })
            const fromAdmin = await table.sendFrom(admin, { type: 'buzz' })

            expect([beforeOpen, withoutParticipant, second, fromAdmin]).toEqual([NOTHING, NOTHING, NOTHING, NOTHING])
            expect(stateBefore).toEqual({ index: 0, status: 'QUESTION_OPEN' })
            expect(locked).toEqual([[ALICE_LOCKED], [BUZZ_ACCEPTED, playSound('BUZZ_PRESSED')], [ALICE_LOCKED, playSound('BUZZ_LOCKED')], [ALICE_LOCKED, playSound('BUZZ_LOCKED')]])
            expect(stateAfter).toEqual({ index: 0, status: 'QUESTION_BUZZED' })
            const hub = hubs.at(-1) as Hub
            await vi.waitFor(() => expect(loggedEvents(hub, 'GAME_BUZZ_IGNORED')).toHaveLength(3))
            expect(loggedEvents(hub, 'GAME_BUZZ_IGNORED').map(({ level, reason, participant_order, game_id }) => ({ level, reason, participant_order, game_id }))).toEqual([
                { level: 40, reason: 'INVALID_STATE', participant_order: null, game_id: table.created.id },
                { level: 40, reason: 'UNKNOWN_PARTICIPANT', participant_order: null, game_id: table.created.id },
                { level: 40, reason: 'INVALID_STATE', participant_order: null, game_id: table.created.id }
            ])
            expect(loggedEvents(hub, 'GAME_BUZZ_RECEIVED').map(({ level, game_id, question_index, participant_order, time_ms }) => ({ level, game_id, question_index, participant_order, time_ms })))
                .toEqual([{ level: 30, game_id: table.created.id, question_index: 0, participant_order: 1, time_ms: expect.any(Number) as unknown }])
        } finally {
            table.sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-012/CA-41 refuses trigger_correction with INVALID_STATE while a SPEED question is open, with or without a buzz, and writes no row', async () => {
        const table = await openFirstSpeedQuestion()
        const { admin, alice } = table.everyone
        try {
            const whileOpen = await table.sendFrom(admin, { type: 'trigger_correction' })
            await table.sendFrom(alice, { type: 'buzz' })
            const afterBuzz = await table.sendFrom(admin, { type: 'trigger_correction' })

            expect(whileOpen).toEqual([[INVALID_STATE], [], [], []])
            expect(afterBuzz).toEqual([[INVALID_STATE], [], [], []])
            expect(savedAnswers()).toEqual([])
            expect(storedGame(table.created.id).status).toBe('QUESTION_BUZZED')
        } finally {
            table.sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-012/CA-1, CA-10, CA-28, CA-31 and CA-32 closes the SPEED question nobody buzzed on when its time limit is over: timer_end then the results to the admin and to the buzzers of the participants, QUESTION_CLOSED, no row written, no buzz taken any more, then the next question opens', async () => {
        const table = await openFirstSpeedQuestion(5)
        const { admin, alice } = table.everyone
        const inboxes = Object.values(table.everyone)
        try {
            await vi.waitFor(() => expect(inboxes.map(inbox => inbox.messages.some(message => message.type === 'timer_end'))).toEqual([true, true, true, true]), { timeout: 10_000 })
            const expired = await Promise.all(inboxes.map(drain))
            const state = storedGame(table.created.id)
            const afterExpiry = await table.sendFrom(alice, { type: 'buzz' })
            const moved = await table.sendFrom(admin, { type: 'trigger_next_question' })

            expect(expired).toEqual([
                [TIMER_END, SPEED_WITHOUT_WINNER_SUMMARY], [TIMER_END, playSound('TIMER_END'), ...withResultSound(speedResultOf(0))], [TIMER_END, playSound('TIMER_END'), ...withResultSound(speedResultOf(0))], [TIMER_END, playSound('TIMER_END')]
            ])
            expect(state).toEqual({ index: 0, status: 'QUESTION_CLOSED' })
            expect(savedAnswers()).toEqual([])
            expect(afterExpiry).toEqual(NOTHING)
            expect(moved).toEqual(NOTHING)
            expect(storedGame(table.created.id)).toEqual({ index: 1, status: 'OPEN' })
        } finally {
            table.sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-012/CA-20, CA-27, CA-31 and CA-32 validates the answer of the buzzer that locked the question: its row alone, SPEED_WIN, with the points of the question, QUESTION_CLOSED, the results to the buzzers and the summary to the admin, then the next question opens', async () => {
        const table = await openFirstSpeedQuestion(5)
        const { admin, alice } = table.everyone
        try {
            await table.sendFrom(alice, { type: 'buzz' })
            const validated = await table.sendFrom(admin, { type: 'validate_answer' })
            const state = storedGame(table.created.id)
            const again = await table.sendFrom(admin, { type: 'validate_answer' })
            const moved = await table.sendFrom(admin, { type: 'trigger_next_question' })

            expect(validated).toEqual([[SPEED_WON_BY_ALICE_SUMMARY], withResultSound({ ...speedResultOf(10), correct: true }), withResultSound(speedResultOf(0)), []])
            expect(state).toEqual({ index: 0, status: 'QUESTION_CLOSED' })
            expect(savedAnswers()).toEqual([expect.objectContaining({ participant_order: 1, answer: 'SPEED_WIN', time_ms: expect.any(Number) as unknown, points_earned: 10, cumulative_score: 10 })])
            expect(again).toEqual([[INVALID_STATE], [], [], []])
            expect(storedGame(table.created.id)).toEqual({ index: 1, status: 'OPEN' })
            expect(moved).toEqual(NOTHING)
        } finally {
            table.sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-012/CA-12, CA-13, CA-19, CA-22 to CA-24 and CA-28 suspends the timer while a buzz holds the question, then runs it again with the time left once the answer is invalidated: buzz_unlocked, no buzz of the invalidated, timer_end and the results when it is over', async () => {
        const table = await openFirstSpeedQuestion(5)
        const { admin, alice, bob, late } = table.everyone
        try {
            await table.sendFrom(alice, { type: 'buzz' })
            await new Promise(done => setTimeout(done, 2_000))   // the judgement takes 2 s: the timer of 5 s that the buzz suspended must not expire at 5 s, nor count these 2 s
            const invalidated = await table.sendFrom(admin, { type: 'invalidate_answer' })
            const unlockedAt = Date.now()
            const state = storedGame(table.created.id)
            const buzzAgain = await table.sendFrom(alice, { type: 'buzz' })
            await vi.waitFor(() => expect([bob, late].map(inbox => inbox.messages.some(message => message.type === 'timer_end'))).toEqual([true, true]), { timeout: 10_000 })
            const timerEndAfterMs = Date.now() - unlockedAt
            const expired = await Promise.all(Object.values(table.everyone).map(drain))

            expect(invalidated).toEqual([[BUZZ_UNLOCKED], [{ type: 'buzz_invalidated' }, playSound('BUZZ_INVALIDATED')], [BUZZ_UNLOCKED], [BUZZ_UNLOCKED]])
            expect(state).toEqual({ index: 0, status: 'QUESTION_OPEN' })
            expect(buzzAgain).toEqual(NOTHING)
            expect(timerEndAfterMs).toBeGreaterThanOrEqual(4_500)
            expect(expired).toEqual([
                [TIMER_END, SPEED_ALICE_INVALIDATED_SUMMARY], [TIMER_END, playSound('TIMER_END'), ...withResultSound(speedResultOf(0))], [TIMER_END, playSound('TIMER_END'), ...withResultSound(speedResultOf(0))], [TIMER_END, playSound('TIMER_END')]
            ])
            expect(storedGame(table.created.id)).toEqual({ index: 0, status: 'QUESTION_CLOSED' })
            expect(savedAnswers()).toEqual([])
            const hub = hubs.at(-1) as Hub
            await vi.waitFor(() => expect(loggedEvents(hub, 'GAME_BUZZ_IGNORED').map(({ reason, participant_order }) => ({ reason, participant_order }))).toEqual([{ reason: 'ALREADY_INVALIDATED', participant_order: 1 }]))
        } finally {
            table.sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-012/CA-12 sends no timer_end and closes nothing after the time limit once a buzz locked the question: the game stays QUESTION_BUZZED', async () => {
        const table = await openFirstSpeedQuestion(5)
        try {
            await table.sendFrom(table.everyone.alice, { type: 'buzz' })
            await new Promise(done => setTimeout(done, 5_500))   // absence test: after the 5 s nothing is sent nor written (the cancellation of the timer itself is proved on the route, not here)
            const afterTheTimeLimit = await Promise.all(Object.values(table.everyone).map(drain))

            expect(afterTheTimeLimit).toEqual(NOTHING)
            expect(storedGame(table.created.id).status).toBe('QUESTION_BUZZED')
        } finally {
            table.sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    // US-008, US-010, US-011, US-012 and the decisions #116 to #122 on the real process: a whole game, from the REST calls that create it to the game_completed that ends it.
    // Four participants play the ten questions of a quiz that mixes four MCQ and six SPEED, all of a time limit of 5 s. Alice and Charlie play; Bob and Dana have a buzzer and never
    // answer nor buzz: the only way two participants share a rank, because the time of a MCQ answer or of a SPEED win is the one of the clock (decisions #119, #136). Bob and Dana
    // are required players of every MCQ, so each MCQ is corrected after its timer_end. Their buzzers connect between Alice's and Charlie's (3, 1, 4, 2), to prove the assignment by order of connection.
    // The game ends by its tenth question, not by a PUT (decision #121 left aside, see decision #156).
    describe('a whole game on the assembled hub', () => {
        const WHOLE_GAME_TIMEOUT_MS = 90_000
        const PLAYERS = ['Alice', 'Bob', 'Charlie', 'Dana']
        const BUZZER_NUMBERS = [3, 1, 4, 2]
        const SILENT_PLAYERS = ['Bob', 'Dana']
        const TIME_LIMIT_MS = 5000
        type Scores = Partial<Record<string, number>>
        type Verdict = 'validate' | 'invalidate'
        // The cumulative scores of Alice and Charlie once the question is corrected, written by hand: the oracle of the rules of points.
        type Turn = { type: 'MCQ', answers: Record<string, string>, scores: Scores } | { type: 'SPEED', buzzes: Array<[string, Verdict]>, scores: Scores }
        const TURNS: Turn[] = [
            { type: 'MCQ', answers: { Alice: 'A', Charlie: 'B' }, scores: { Alice: 10, Charlie: 0 } },
            { type: 'SPEED', buzzes: [['Charlie', 'invalidate'], ['Alice', 'validate']], scores: { Alice: 20, Charlie: 0 } },
            { type: 'MCQ', answers: { Alice: 'A', Charlie: 'A' }, scores: { Alice: 30, Charlie: 10 } },
            { type: 'SPEED', buzzes: [['Charlie', 'validate']], scores: { Alice: 30, Charlie: 20 } },
            { type: 'SPEED', buzzes: [['Alice', 'validate']], scores: { Alice: 40, Charlie: 20 } },
            { type: 'MCQ', answers: { Alice: 'A', Charlie: 'C' }, scores: { Alice: 50, Charlie: 20 } },
            { type: 'SPEED', buzzes: [['Charlie', 'validate']], scores: { Alice: 50, Charlie: 30 } },
            { type: 'SPEED', buzzes: [['Alice', 'invalidate'], ['Charlie', 'validate']], scores: { Alice: 50, Charlie: 40 } },
            { type: 'MCQ', answers: { Alice: 'D', Charlie: 'B' }, scores: { Alice: 50, Charlie: 40 } },
            { type: 'SPEED', buzzes: [['Alice', 'validate']], scores: { Alice: 60, Charlie: 40 } }
        ]
        const buzzerNameOf = (name: string) => 'quiz_buzzer_' + String(BUZZER_NUMBERS[PLAYERS.indexOf(name)]).padStart(2, '0')
        const orderOf = (name: string) => PLAYERS.indexOf(name) + 1
        const scoreOf = (scores: Scores, name: string) => scores[name] ?? 0
        // Indexing a list that the test built: a hole is a mistake of the test, not a case.
        const defined = <T>(value: T | undefined): T => {
            if (value === undefined) throw new Error('The test expected a value here.')
            return value
        }

        // The ranking of the game, whatever the question: Alice before Charlie (a higher score), both before Bob and Dana (they answered, so a shorter time than a MCQ without answer),
        // Bob and Dana with the same score and the same time, the same rank, in the order of the participants. The time of a player who answered is the clock's.
        const RANKED_PLAYERS: ReadonlyArray<readonly [string, number]> = [['Alice', 1], ['Charlie', 2], ['Bob', 3], ['Dana', 3]]
        const rankingOf = (scores: Scores, mcqPlayed: number) => RANKED_PLAYERS.map(([name, rank]) => ({
            rank, participant_name: name, cumulative_score: scoreOf(scores, name), total_time_ms: SILENT_PLAYERS.includes(name) ? TIME_LIMIT_MS * mcqPlayed : expect.any(Number) as unknown
        }))

        interface Hall { port: number, request: HubRequest, gameId: string, started: Response, admin: Inbox, players: Inbox[], everyone: Inbox[], received: object[][] }

        async function seatHall(): Promise<Hall> {
            const port = await startSeededHub({ MAX_REQUESTS_PER_MINUTE: '1000', NODE_NO_WARNINGS: '1' })
            const request = requestAs(port, await loginAs(port, ADMIN))
            const quiz = await createQuizOfQuestions(request, await createQuestions(request, TURNS.map(turn => turn.type), 5))
            const created = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: PLAYERS })).json() as { id: string }
            const players: Inbox[] = []
            for (const number of BUZZER_NUMBERS) players.push(listenTo(await connectBuzzer(port, 'quiz_buzzer_' + String(number).padStart(2, '0'), number)))
            const started = await request('POST', '/api/v1/games/' + created.id + '/start')
            const admin = await connectListening(port, ADMIN)
            const everyone = [admin, ...players]
            return { port, request, gameId: created.id, started, admin, players, everyone, received: everyone.map((): object[] => []) }
        }

        // The message of a client, then what every client of the hall has received since the last message, kept in hall.received. The sender is drained first: once its game_state_sync is back, the hub has handled its message.
        async function send(hall: Hall, sender: Inbox, message: object): Promise<void> {
            sender.socket.send(JSON.stringify(message))
            const senderMessages = await drain(sender)
            const messages = await Promise.all(hall.everyone.map(async inbox => inbox === sender ? senderMessages : await drain(inbox)))
            hall.received.forEach((received, index) => received.push(...defined(messages[index])))
        }

        async function awaitTimerEnd(hall: Hall): Promise<void> {
            await vi.waitFor(() => expect(hall.everyone.map(inbox => inbox.messages.some(message => message.type === 'timer_end'))).toEqual(hall.everyone.map(() => true)), { timeout: 10_000 })
            const messages = await Promise.all(hall.everyone.map(drain))
            hall.received.forEach((received, index) => received.push(...defined(messages[index])))
        }

        const takeReceived = (hall: Hall): object[][] => hall.received.map(list => list.splice(0))
        const playerOf = (hall: Hall, name: string): Inbox => defined(hall.players[orderOf(name) - 1])

        async function playMcq(hall: Hall, answers: Record<string, string>): Promise<void> {
            await send(hall, hall.admin, { type: 'trigger_title' })
            await send(hall, hall.admin, { type: 'trigger_choices' })
            for (const name of PLAYERS.filter(player => player in answers)) await send(hall, playerOf(hall, name), { type: 'answer', value: answers[name] })
            await awaitTimerEnd(hall)
            await send(hall, hall.admin, { type: 'trigger_correction' })
        }

        async function playSpeed(hall: Hall, buzzes: Array<[string, Verdict]>): Promise<void> {
            await send(hall, hall.admin, { type: 'trigger_title' })
            for (const [name, verdict] of buzzes) {
                await send(hall, playerOf(hall, name), { type: 'buzz' })
                await send(hall, hall.admin, { type: verdict === 'validate' ? 'validate_answer' : 'invalidate_answer' })
            }
        }

        const titleOf = (index: number) => 'Quelle est la capitale numéro ' + (index + 1)

        // What the admin, then the buzzers of Alice, Bob, Charlie and Dana receive of a MCQ turn, from its title to its results.
        function mcqReception(index: number, answers: Record<string, string>, scores: Scores, previous: Scores, mcqPlayed: number): object[][] {
            const gained = (name: string) => scoreOf(scores, name) - scoreOf(previous, name)
            const opening = [{ ...FIRST_QUESTION_TITLE, question_index: index, title: titleOf(index), time_limit: 5 }, { ...FIRST_QUESTION_CHOICES, question_index: index }]
            const answered = PLAYERS.filter(name => name in answers)
            const line = (name: string) => ({
                participant_order: orderOf(name), participant_name: name, answer: answers[name] ?? null, time_ms: name in answers ? expect.any(Number) as unknown : TIME_LIMIT_MS,
                correct: gained(name) > 0, points_earned: gained(name), cumulative_score: scoreOf(scores, name)
            })
            const admin = [
                ...opening,
                ...answered.map(name => ({ type: 'player_answered', participant_order: orderOf(name), participant_name: name, answer: answers[name], time_ms: expect.any(Number) as unknown })),
                TIMER_END, summaryOf(PLAYERS.map(line), rankingOf(scores, mcqPlayed))
            ]
            const buzzers = PLAYERS.map(name => [
                ...opening, ...(name in answers ? [ANSWER_RECEIVED] : []), TIMER_END, playSound('TIMER_END'), ...withResultSound(resultOf(answers[name] ?? null, gained(name), scoreOf(scores, name)))
            ])
            return [admin, ...buzzers]
        }

        // What a viewer (null for the admin) receives when a buzzer buzzes and the admin judges it: the buzzer is accepted, the other buzzers are told it is locked, each followed by its sound,
        // the admin is told it is locked without a sound; invalidated, the buzzer is told so, then hears BUZZ_INVALIDATED, and the others that the buzzers are open again.
        function buzzEvents(viewer: string | null, buzzer: string, verdict: Verdict): object[] {
            const lockedForOthers = { type: 'buzz_locked', buzzer_username: buzzerNameOf(buzzer), participant_order: orderOf(buzzer), participant_name: buzzer }
            const locked = viewer === buzzer ? [BUZZ_ACCEPTED, playSound('BUZZ_PRESSED')] : [lockedForOthers, ...(viewer === null ? [] : [playSound('BUZZ_LOCKED')])]
            if (verdict === 'validate') return locked
            return [...locked, ...(viewer === buzzer ? [{ type: 'buzz_invalidated' }, playSound('BUZZ_INVALIDATED')] : [{ type: 'buzz_unlocked', remaining_seconds: expect.any(Number) as unknown }])]
        }

        // What the admin, then the buzzers of Alice, Bob, Charlie and Dana receive of a SPEED turn: the question opens, the buzzes and their judgements, the results of the validated answer.
        function speedReception(index: number, buzzes: Array<[string, Verdict]>, scores: Scores, previous: Scores, mcqPlayed: number): object[][] {
            const gained = (name: string) => scoreOf(scores, name) - scoreOf(previous, name)
            const opening = { ...SPEED_QUESTION_OPEN, question_index: index, title: titleOf(index) }
            const winner = defined(buzzes.at(-1))[0]
            const entry = (name: string, status: string) => ({
                participant_order: orderOf(name), participant_name: name, status, time_ms: status === 'winner' ? expect.any(Number) as unknown : TIME_LIMIT_MS, points_earned: gained(name), cumulative_score: scoreOf(scores, name)
            })
            const summary = {
                type: 'question_result_summary', ranking: rankingOf(scores, mcqPlayed),
                winner: { participant_order: orderOf(winner), participant_name: winner, time_ms: expect.any(Number) as unknown, points_earned: gained(winner), cumulative_score: scoreOf(scores, winner) },
                buzzers: buzzes.map(([name, verdict]) => entry(name, verdict === 'validate' ? 'winner' : 'invalidated'))
            }
            const admin = [opening, ...buzzes.flatMap(([name, verdict]) => buzzEvents(null, name, verdict)), summary]
            const buzzers = PLAYERS.map(name => [
                opening, ...buzzes.flatMap(([buzzer, verdict]) => buzzEvents(name, buzzer, verdict)),
                ...withResultSound({ type: 'question_result', correct_answer: 'Paris', correct: name === winner, points_earned: gained(name), cumulative_score: scoreOf(scores, name) })
            ])
            return [admin, ...buzzers]
        }

        it('US-008/CA-1, US-010/CA-1, CA-59 and CA-68, US-011/CA-31 and US-012/CA-33 plays the ten questions of a game, four MCQ and six SPEED, with four buzzers assigned in the order of their connection, and ends it with game_completed: the final ranking to the admin and to every buzzer, COMPLETED, the scores saved', async () => {
            const hall = await seatHall()
            try {
                expect([hall.started.status, (await hall.started.json() as { status: string, participants: object[] })]).toEqual([200, expect.objectContaining({
                    status: 'OPEN',
                    participants: PLAYERS.map(name => ({ order: orderOf(name), name, buzzer_username: buzzerNameOf(name) }))
                })])

                let mcqPlayed = 0
                const winnerTimes: number[] = []   // the time of each SPEED winner, as the admin was told (US-012 CA-27, #145)
                for (const [index, turn] of TURNS.entries()) {
                    const previous = index === 0 ? {} : defined(TURNS[index - 1]).scores
                    if (index > 0) await send(hall, hall.admin, { type: 'trigger_next_question' })
                    if (turn.type === 'MCQ') await playMcq(hall, turn.answers)
                    else await playSpeed(hall, turn.buzzes)
                    mcqPlayed += turn.type === 'MCQ' ? 1 : 0
                    const expected = turn.type === 'MCQ' ? mcqReception(index, turn.answers, turn.scores, previous, mcqPlayed) : speedReception(index, turn.buzzes, turn.scores, previous, mcqPlayed)
                    const received = takeReceived(hall)
                    expect(received, 'question ' + (index + 1)).toEqual(expected)
                    if (turn.type === 'SPEED') winnerTimes.push((defined(received[0]).at(-1) as { winner: { time_ms: number } }).winner.time_ms)
                    expect(storedGame(hall.gameId), 'question ' + (index + 1)).toEqual({ index, status: 'QUESTION_CLOSED' })
                }

                await send(hall, hall.admin, { type: 'trigger_next_question' })
                const gameCompleted = { type: 'game_completed', ranking: rankingOf(defined(TURNS.at(-1)).scores, mcqPlayed) }
                const completed = takeReceived(hall)
                expect(completed).toEqual([[gameCompleted], ...hall.players.map(() => [gameCompleted, playSound('GAME_END')])])
                expect(await statusOf(hall.request, hall.gameId)).toBe('COMPLETED')
                expect(storedGame(hall.gameId)).toEqual({ index: 9, status: 'COMPLETED' })
                const saved = savedAnswers() as Array<{ participant_order: number, answer: string | null, time_ms: number, points_earned: number }>
                expect(saved).toHaveLength(PLAYERS.length * mcqPlayed + (TURNS.length - mcqPlayed))
                expect(PLAYERS.map(name => saved.filter(row => row.participant_order === orderOf(name)).reduce((sum, row) => sum + row.points_earned, 0))).toEqual([60, 0, 40, 0])
                expect(PLAYERS.map(name => saved.filter(row => row.participant_order === orderOf(name)).reduce((sum, row) => sum + (row.answer === null ? row.time_ms : 0), 0))).toEqual([0, 20_000, 0, 20_000])
                expect(saved.filter(row => row.answer === 'SPEED_WIN')).toHaveLength(6)
                // US-012 CA-27: the row of a SPEED winner keeps the time that the admin was told, within the time limit; US-011 CA-26 and #119: the total time of the final ranking is the sum of the saved times.
                const winnerRows = saved.filter(row => row.answer === 'SPEED_WIN').map(row => row.time_ms)
                expect(winnerRows.every(time => time > 0 && time <= TIME_LIMIT_MS)).toBe(true)
                expect([...winnerRows].sort((first, second) => first - second)).toEqual([...winnerTimes].sort((first, second) => first - second))
                const finalRanking = (defined(completed[0])[0] as { ranking: Array<{ participant_name: string, total_time_ms: number }> }).ranking
                expect(finalRanking.map(entry => entry.total_time_ms)).toEqual(finalRanking.map(entry => saved.filter(row => row.participant_order === orderOf(entry.participant_name)).reduce((sum, row) => sum + row.time_ms, 0)))
            } finally {
                hall.everyone.forEach(inbox => inbox.socket.close())
            }
        }, WHOLE_GAME_TIMEOUT_MS)
    })
})

// The helpers that start a real hub are themselves proved here: another server of the run may take the port of a test between
// the probe of freePort and the start of the hub (run CI 48544838461 of main), and the test must then never talk to that server.
describe('real hub test support: each test talks to its own hub', () => {
    let releases: Array<() => Promise<void>>

    beforeEach(() => {
        releases = []
    })

    afterEach(async () => {
        await Promise.all(releases.map(release => release()))
    })

    // A server of another test, holding a port on every IPv4 interface as the hub would: it accepts connections, so a probe
    // of the port alone cannot tell it from the hub.
    async function foreignServerPort(): Promise<number> {
        const holder = await occupyPort()
        releases.push(holder.release)
        return holder.port
    }

    it('waitUntilListening rejects when the hub stopped on a port that another server holds, although that server accepts connections there', async () => {
        const port = await foreignServerPort()
        const hub = startHub(String(port))

        await expect(waitUntilListening(hub, port)).rejects.toThrow('The hub stopped before listening on ' + port)
        expect(hub.errors()).toContain('EADDRINUSE')
    }, TEST_TIMEOUT_MS)

    // An absence: the wait is observed for half a second, then left to fail when the hub is stopped after the test.
    it('waitUntilListening does not take a hub that listens on another port for one that listens on the awaited port', async () => {
        const { hub } = await startHubOnFreePort()
        const awaitedPort = await freePort()

        const outcome = await Promise.race([
            waitUntilListening(hub, awaitedPort).then(() => 'listening', () => 'failed'),
            new Promise(done => setTimeout(() => done('still waiting'), 500))
        ])

        expect(outcome).toBe('still waiting')
    }, TEST_TIMEOUT_MS)

    it('startHubOnFreePort starts the hub again on another free port when the first one was taken before the hub could listen there', async () => {
        const takenPort = await foreignServerPort()
        const ports = [takenPort]

        const { hub, port } = await startHubOnFreePort({}, { nextPort: async () => ports.shift() ?? freePort() })

        expect(port).not.toBe(takenPort)
        expect(hubs.map(started => started.errors().includes('EADDRINUSE'))).toEqual([true, false])
        expect(hubs[1]).toBe(hub)
        expect((await fetch('http://127.0.0.1:' + port + '/api/v1/health')).status).toBe(200)
    }, TEST_TIMEOUT_MS)

    it('startHubOnFreePort calls its beforeEachAttempt with the port of each attempt, before the hub of that attempt is started', async () => {
        const takenPort = await foreignServerPort()
        const ports = [takenPort]
        const attempts: { port: number, hubsStarted: number }[] = []

        const { port } = await startHubOnFreePort({}, {
            nextPort: async () => ports.shift() ?? freePort(),
            beforeEachAttempt: attemptPort => attempts.push({ port: attemptPort, hubsStarted: hubs.length })
        })

        expect(attempts).toEqual([{ port: takenPort, hubsStarted: 0 }, { port, hubsStarted: 1 }])
    }, TEST_TIMEOUT_MS)

    it('startHubOnFreePort gives up, naming its attempts and giving the last failure, with the console of its hub, as the cause, once its port was taken on each of them', async () => {
        const takenPort = await foreignServerPort()

        const failure = await startHubOnFreePort({}, { nextPort: () => Promise.resolve(takenPort) }).catch((error: unknown) => error)

        expect(failure).toMatchObject({ message: 'The hub of the test found its port taken on each of 3 attempts' })
        expect(String((failure as Error).cause)).toContain('The hub stopped before listening on ' + takenPort + '. Console: ')
        expect(String((failure as Error).cause)).toContain('EADDRINUSE')
        expect(hubs).toHaveLength(3)
    }, TEST_TIMEOUT_MS)

    it('startHubOnFreePort does not start the hub again when it stopped for another cause than a taken port', async () => {
        await expect(startHubOnFreePort({ JWT_SECRET: 'too short' })).rejects.toThrow('The hub stopped before listening on')
        expect(hubs).toHaveLength(1)
    }, TEST_TIMEOUT_MS)

    it.each([[1234, 1235], [MAX_PORT, MAX_PORT - 1]])('anotherPortThan gives for port %i the other valid port %i', (port, other) => {
        expect(anotherPortThan(port)).toBe(other)
    })

    // The module preloaded by withRequestedPortsRecorded never guesses the port to redirect: loaded alone, in a bare node process.
    function loadRequestedPortsModule(variables: Record<string, string | undefined>) {
        const env = { ...process.env, REQUESTED_PORTS_FILE: undefined, REDIRECTED_PORT: undefined, ...variables }
        return spawnSync(process.execPath, [REQUESTED_PORTS_IMPORT, '-e', ''], { env, encoding: 'utf8', timeout: WAIT_MS })
    }

    // The line of the error message itself: node also prints the source line of the throw, which names REDIRECTED_PORT whatever the message says.
    const REFUSAL_NAMING_REDIRECTED_PORT = /^Error: requested-ports\.mjs: .*\bREDIRECTED_PORT\b/m
    // The exit code of node for an exception thrown while a module given to --import loads.
    const UNCAUGHT_EXCEPTION_EXIT_CODE = 1

    it.each([undefined, '', 'abc', '3000x', ' 3000'])('requested-ports.mjs stops at load when REQUESTED_PORTS_FILE is set and REDIRECTED_PORT is %j, with an error that names REDIRECTED_PORT', (redirectedPort) => {
        const loaded = loadRequestedPortsModule({ REQUESTED_PORTS_FILE: requestedPortsFile(), REDIRECTED_PORT: redirectedPort })

        expect(loaded.status).toBe(UNCAUGHT_EXCEPTION_EXIT_CODE)
        expect(loaded.stderr).toMatch(REFUSAL_NAMING_REDIRECTED_PORT)
    }, TEST_TIMEOUT_MS)

    // '0' and MAX_PORT + 1 load too: the module checks no port range, that of readPort, which alone gives the value, is never copied there.
    it.each(['0', '1', '3000', String(MAX_PORT), String(MAX_PORT + 1)])('requested-ports.mjs loads when REQUESTED_PORTS_FILE is set and REDIRECTED_PORT is %j', (redirectedPort) => {
        expect(loadRequestedPortsModule({ REQUESTED_PORTS_FILE: requestedPortsFile(), REDIRECTED_PORT: redirectedPort })).toMatchObject({ status: 0, stderr: '' })
    }, TEST_TIMEOUT_MS)

    // A bare node process, with the module preloaded, that listens as Fastify does (an options object, every IPv4 interface) on LISTEN_PORT:
    // it writes the port that it bound, or the code of its failure.
    const LISTEN_AS_THE_HUB = "const server = require('node:net').createServer();"
        + "server.once('error', error => { console.error(error.code); process.exitCode = 2 });"
        + "server.listen({ port: Number(process.env.LISTEN_PORT), host: '0.0.0.0' }, () => { console.log(server.address().port); server.close() })"

    function listenWithRequestedPortsModule(redirectedPort: number, listenPort: number) {
        const env = { ...process.env, REQUESTED_PORTS_FILE: requestedPortsFile(), REDIRECTED_PORT: String(redirectedPort), LISTEN_PORT: String(listenPort) }
        const listened = spawnSync(process.execPath, [REQUESTED_PORTS_IMPORT, '-e', LISTEN_AS_THE_HUB], { env, encoding: 'utf8', timeout: WAIT_MS })
        return { status: listened.status, stderr: listened.stderr, boundPort: Number(listened.stdout.trim()) }
    }

    // The port redirected is the one given, never a port of the module's own: a port other than the default one, held by another server,
    // is asked for and recorded, yet another port is bound.
    it('requested-ports.mjs binds a port that the system picks when the listen asks for the port named by REDIRECTED_PORT, and records the port asked for', async () => {
        const held = await occupyPort()
        try {
            const listened = listenWithRequestedPortsModule(held.port, held.port)

            expect(held.port).not.toBe(DEFAULT_PORT)
            expect(listened).toMatchObject({ status: 0, stderr: '' })
            expect(listened.boundPort).toBeGreaterThan(0)
            expect(listened.boundPort).not.toBe(held.port)
            expect(requestedPorts()).toEqual([String(held.port)])
        } finally {
            await held.release()
        }
    }, TEST_TIMEOUT_MS)

    it('requested-ports.mjs binds as it is, and records, a port other than the one named by REDIRECTED_PORT', async () => {
        const held = await occupyPort()
        try {
            const free = await freePort()

            const listened = listenWithRequestedPortsModule(held.port, free)

            expect(listened).toMatchObject({ status: 0, stderr: '', boundPort: free })
            expect(requestedPorts()).toEqual([String(free)])
        } finally {
            await held.release()
        }
    }, TEST_TIMEOUT_MS)

    const REFUSAL_NAMING_REDIRECTED_DISCOVERY_PORT = /^Error: requested-ports\.mjs: .*\bREDIRECTED_DISCOVERY_PORT\b/m

    it.each(['', 'abc', ' 47000'])('requested-ports.mjs stops at load when REDIRECTED_DISCOVERY_PORT is %j, with an error that names REDIRECTED_DISCOVERY_PORT', (redirectedDiscoveryPort) => {
        const loaded = loadRequestedPortsModule({ REQUESTED_PORTS_FILE: requestedPortsFile(), REDIRECTED_PORT: '3000', REDIRECTED_DISCOVERY_PORT: redirectedDiscoveryPort })

        expect(loaded.status).toBe(UNCAUGHT_EXCEPTION_EXIT_CODE)
        expect(loaded.stderr).toMatch(REFUSAL_NAMING_REDIRECTED_DISCOVERY_PORT)
    }, TEST_TIMEOUT_MS)

    // A bare node process, with the module preloaded, that binds a UDP socket as the hub does (an options object, every IPv4 interface)
    // on BIND_PORT: it writes the port that it bound, or the code of its failure.
    const BIND_AS_THE_HUB = "const socket = require('node:dgram').createSocket('udp4');"
        + "socket.once('error', error => { console.error(error.code); process.exitCode = 2 });"
        + "socket.bind({ port: Number(process.env.BIND_PORT) }, () => { console.log(socket.address().port); socket.close() })"

    function bindWithRequestedPortsModule(redirectedDiscoveryPort: number, bindPort: number) {
        const env = { ...process.env, REQUESTED_PORTS_FILE: requestedPortsFile(), REDIRECTED_PORT: '3000', REDIRECTED_DISCOVERY_PORT: String(redirectedDiscoveryPort), BIND_PORT: String(bindPort) }
        const bound = spawnSync(process.execPath, [REQUESTED_PORTS_IMPORT, '-e', BIND_AS_THE_HUB], { env, encoding: 'utf8', timeout: WAIT_MS })
        return { status: bound.status, stderr: bound.stderr, boundPort: Number(bound.stdout.trim()) }
    }

    it.each([
        ['binds a UDP port that the system picks when the bind asks for the port named by REDIRECTED_DISCOVERY_PORT', true],
        ['binds as it is a UDP port other than the one named by REDIRECTED_DISCOVERY_PORT', false]
    ] as const)('requested-ports.mjs %s, and records the UDP port asked for apart from the ports of listen', async (_name, redirected) => {
        const held = await occupyUdpPort()
        try {
            const asked = redirected ? held.port : await freeUdpPort()

            const bound = bindWithRequestedPortsModule(held.port, asked)

            expect(bound).toMatchObject({ status: 0, stderr: '' })
            expect(bound.boundPort === asked).toBe(!redirected)
            expect(requestedDiscoveryPorts()).toEqual([String(asked)])
            expect(requestedPorts()).toEqual([])
        } finally {
            await held.release()
        }
    }, TEST_TIMEOUT_MS)

    it('requested-ports.mjs stays inert without REQUESTED_PORTS_FILE, even without REDIRECTED_PORT', () => {
        expect(loadRequestedPortsModule({})).toMatchObject({ status: 0, stderr: '' })
    }, TEST_TIMEOUT_MS)
})
