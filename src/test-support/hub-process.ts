import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { networkInterfaces, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readDiscoveryPort, readPort } from '../common/read-port'
import { freePort, startOnFreePortWith } from './hub-on-free-port'
import { restorePermissions } from './file-permissions'
import { beforeEach, afterEach, expect, inject } from 'vitest'
import { heldUdpPort } from './held-udp-port'

// `npm start` runs `tsx src/index.ts`: the tests start the same entry point in a child process.
const TSX_CLI = resolve(__dirname, '../../node_modules/tsx/dist/cli.mjs')
const INDEX = resolve(__dirname, '../index.ts')
// Preloaded into the hub (`--import`, as a file URL so that a Windows path or a space is no trouble): the machine then has no non-loopback IPv4 interface.
export const LOOPBACK_ONLY_NETWORK = { NODE_OPTIONS: '--import=' + pathToFileURL(resolve(__dirname, 'loopback-only-network.mjs')).href, LOOPBACK_ONLY_NETWORK: '1' }
// Preloaded into the hub, after loopback-only-network.mjs when both are given: every port that the hub asks for is written in a file of the test,
// never on its console, and a listen asked on the port named by REDIRECTED_PORT binds a port that the system picks (src/test-support/requested-ports.mjs).
// The port redirected is the default port of the hub, read from the production rule and not written here a second time: DEFAULT_PORT below
// is the value that the CDC expects (US-001 CA-5), so that a changed default makes the tests of the default port fail without opening it.
export const REQUESTED_PORTS_IMPORT = '--import=' + pathToFileURL(resolve(__dirname, 'requested-ports.mjs')).href
export const JWT_SECRET = 'j'.repeat(32)
export const DEFAULT_PORT = 3000
export const MAX_PORT = 65535
export const WAIT_MS = 20_000
export const TEST_TIMEOUT_MS = 30_000

export interface Exit {
    code: number | null
    signal: NodeJS.Signals | null
}

export interface Hub {
    child: ChildProcess
    console: () => string
    errors: () => string
    standardOutput: () => string
    exited: Promise<Exit>
}

export let workDirectory: string
export let hubs: Hub[]

// The files of the certificate of the hub in its working directory (US-024/CA-1).
export const CERTIFICATE_DIRECTORY = 'tls'
export const KEY_FILE = join(CERTIFICATE_DIRECTORY, 'hub-key.pem')
export const CERTIFICATE_FILE = join(CERTIFICATE_DIRECTORY, 'hub-cert.pem')

// Gives each test of the calling file its own work directory and stops the hubs that it started.
// The directory holds the certificate of the run, which the clients of the tests trust: a hub reuses it, as on its second start.
export function useHubWorkDirectory(): void {
    beforeEach(() => {
        workDirectory = mkdtempSync(join(tmpdir(), 'quiz-hub-startup-'))
        const { key, cert } = inject('hubCertificate')
        mkdirSync(join(workDirectory, CERTIFICATE_DIRECTORY))
        writeFileSync(join(workDirectory, KEY_FILE), key)
        writeFileSync(join(workDirectory, CERTIFICATE_FILE), cert)
        hubs = []
    })

    afterEach(async () => {
        hubs.forEach(killProcessTree)
        await Promise.all(hubs.map(hub => hub.exited))
        restorePermissions(workDirectory)
        rmSync(workDirectory, { recursive: true, force: true, maxRetries: 5 })
    })
}

// The environment is explicit, so that the result depends neither on a .env nor on the machine.
// The working directory is the temporary one, so that no .env of the repository is read either.
// An override valued undefined removes the variable from the environment of the hub.
// Each hub answers the buzzers on the UDP port of the number of its HTTP port (US-023: they may be equal), unless the test names another:
// no hub of the tests binds the default discovery port of the machine, but one whose PORT is left out (''), which withRequestedPortsRecorded redirects.
export function startHub(port: string, overrides: Record<string, string | undefined> = {}): Hub {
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

// The directory of the journals of the hub, in its working directory (US-022 CA-12).
export const JOURNAL_DIRECTORY = 'logs'

// What the hub left in its working directory, besides the directory of the uploads that it always creates (US-016), the one of its certificate (US-024) and the one of its journals (US-022).
export function filesOfWorkDirectory(): string[] {
    return readdirSync(workDirectory).filter(name => name !== 'uploads' && name !== CERTIFICATE_DIRECTORY && name !== JOURNAL_DIRECTORY)
}

// The files that the hub made in its journal directory, by name.
export function journalFiles(): string[] {
    return readdirSync(join(workDirectory, JOURNAL_DIRECTORY)).sort()
}

// The text of the journal file of the single hub of the test.
export function journalText(): string {
    const [name, ...others] = journalFiles()
    if (name === undefined || others.length > 0) throw new Error('Expected one journal file, found: ' + [name, ...others].join(', '))
    return readFileSync(join(workDirectory, JOURNAL_DIRECTORY, name), 'utf8')
}

// Its lines, parsed.
export function journalLines(): Record<string, unknown>[] {
    return journalText().split('\n').filter(line => line !== '').map(line => JSON.parse(line) as Record<string, unknown>)
}

// tsx starts the program in a second process: the whole tree must go, or a hub would stay on its port.
export function killProcessTree(hub: Hub): void {
    const pid = hub.child.pid
    if (pid === undefined || hub.child.exitCode !== null || hub.child.signalCode !== null) return
    if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'])
    } else {
        try { process.kill(-pid, 'SIGKILL') } catch { /* the group is already gone */ }
    }
}

export async function exitOf(hub: Hub): Promise<Exit> {
    const timeout = new Promise<'timeout'>(done => setTimeout(() => done('timeout'), WAIT_MS))
    const result = await Promise.race([hub.exited, timeout])
    if (result === 'timeout') throw new Error('The hub is still running after ' + WAIT_MS + ' ms. Console: ' + hub.console())
    return result
}

export function canConnect(port: number, host = '127.0.0.1'): Promise<boolean> {
    return new Promise(done => {
        const socket = connect({ host, port })
        socket.once('connect', () => { socket.destroy(); done(true) })
        socket.once('error', () => { socket.destroy(); done(false) })
    })
}

// Fastify logs each address that the server is bound to, with the port that the system gave it, once listen has succeeded.
// Unlike a connection to the port, which another server of the run may accept, this line can only come from this hub.
function saysListeningOn(hub: Hub, port: number): boolean {
    return hub.standardOutput().includes('"Server listening at https://127.0.0.1:' + port + '"')
}

export async function waitUntilListening(hub: Hub, port: number): Promise<void> {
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
export async function waitForStandardOutput(hub: Hub, text: string): Promise<void> {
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
export function startHubOnFreePort(overrides: Record<string, string | undefined> = {},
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
export function withRequestedPortsRecorded(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
    const nodeOptions = [overrides.NODE_OPTIONS, REQUESTED_PORTS_IMPORT].filter(option => option !== undefined).join(' ')
    return { ...overrides, NODE_OPTIONS: nodeOptions, REQUESTED_PORTS_FILE: requestedPortsFile(), REDIRECTED_PORT: String(readPort({})), REDIRECTED_DISCOVERY_PORT: String(readDiscoveryPort({})) }
}

export function requestedPortsFile(): string {
    return join(workDirectory, 'requested-ports')
}

// The ports that the hub asked to listen on, in order; none when it never asked. A refused hub is proved this way, by the hub itself:
// whether something answers on its port depends on the other servers of the run too.
export function requestedPorts(): string[] {
    return requestedLines().filter(line => !line.startsWith(UDP_LINE))
}

// The UDP ports that the hub asked to bind, in order (US-023/CA-1): recorded in the same file, apart from the ports of listen.
export function requestedDiscoveryPorts(): string[] {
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
const LISTENING_ON_LOOPBACK = /"Server listening at https:\/\/127\.0\.0\.1:(\d+)"/

export async function waitForBoundPort(hub: Hub): Promise<number> {
    await waitUntil(() => LISTENING_ON_LOOPBACK.test(hub.standardOutput()), 'the hub did not say that it listens', hub)
    return Number(LISTENING_ON_LOOPBACK.exec(hub.standardOutput())?.[1])
}

// The first IPv4 address that is not a loopback one: the rule of US-001 CA-3, computed here from the machine
// so that the test depends on no fixed address. Undefined when the machine has no such interface.
export const FIRST_NON_LOOPBACK_IPV4 = Object.values(networkInterfaces()).flat()
    .find(entry => entry?.family === 'IPv4' && !entry.internal)?.address
export const NO_NON_LOOPBACK_IPV4 = FIRST_NON_LOOPBACK_IPV4 === undefined
const SECONDS_PER_DAY = 86_400

// The startup messages are the standard output lines that are not Fastify's JSON log lines (not prescribed, see US-001):
// those say "Server listening at https://127.0.0.1:<port>" too, which the messages themselves must not.
export function startupLines(hub: Hub): string[] {
    return hub.standardOutput().split(/\r?\n/).filter(line => line.trim() !== '' && !line.startsWith('{'))
}

export async function waitForStartupAnnouncement(hub: Hub, port: number): Promise<void> {
    await waitUntil(() => startupLines(hub).some(line => line.includes(':' + port)), 'the startup announcement of port ' + port + ' was not written on the standard output', hub)
}

export function secondsOfDay(instant: number, timeZone: string): number {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(instant))
    const part = (type: string) => Number(parts.find(candidate => candidate.type === type)?.value)
    return part('hour') * 3600 + part('minute') * 60 + part('second')
}

// Compared as seconds of the day, modulo a day, so that a window that crosses a minute, an hour or midnight is no special case.
export function isInWindow(seconds: number, windowStart: number, windowEnd: number): boolean {
    const modulo = (value: number) => ((value % SECONDS_PER_DAY) + SECONDS_PER_DAY) % SECONDS_PER_DAY
    return modulo(seconds - windowStart) <= modulo(windowEnd - windowStart)
}

export function writeEnvFilePort(port: number): void {
    writeFileSync(join(workDirectory, '.env'), 'PORT=' + port + '\n')
}

// A valid port that differs from the given one by construction: a second probe of a free port could give the same one.
export function anotherPortThan(port: number): number {
    return port === MAX_PORT ? port - 1 : port + 1
}

// A database with the eleven accounts, made by the seed as `npm run seed` does.
export function seedAccounts(databasePath: string): void {
    const environment: Record<string, string> = { SEED_PASSWORD_ADMIN: 'an-admin-password-1', BCRYPT_COST: '4', NODE_OPTIONS: '--disable-warning=DEP0205', SQLITE_DB_PATH: databasePath }
    for (let i = 1; i <= 10; i++) environment[`SEED_PASSWORD_BUZZER_${String(i).padStart(2, '0')}`] = `a-buzzer-password-${i}`
    const result = spawnSync(process.execPath, [TSX_CLI, resolve(__dirname, '../seed.ts')], { cwd: workDirectory, env: environment, encoding: 'utf8' })
    if (result.status !== 0) throw new Error('The seed failed: ' + result.stderr)
}

export function expectRefusedWithoutListening(hub: Hub, exit: Exit): void {
    expect(exit).toEqual({ code: 1, signal: null })
    expect(hub.errors()).toMatch(STARTUP_FAILURE)
    expect(hub.errors()).not.toMatch(STACK_TRACE)
    expect(hub.console()).not.toContain('Server started')
    expect(hub.console()).not.toContain('Listening on')
}

// A hub that leaves with exit code 1 and a single startup error, having listened on nothing; resolves with it for the assertions on the message.
export async function refusedHub(overrides: Record<string, string | undefined>, port?: string): Promise<Hub> {
    const hub = startHub(port ?? String(await freePort()), withRequestedPortsRecorded(overrides))
    expectRefusedWithoutListening(hub, await exitOf(hub))
    expect(hub.errors().match(/Server starting failed:/g)).toHaveLength(1)
    expect(requestedPorts()).toEqual([])
    return hub
}

export const SQLITE_DB_PATH_REFUSAL = 'Server starting failed: SQLITE_DB_PATH cannot be empty or made only of whitespace.'

// A UDP port that is free when probed, never the default discovery port of the hub, which a hub of the machine may hold.
export async function freeUdpPort(): Promise<number> {
    for (;;) {
        const probe = await heldUdpPort()
        await probe.release()
        if (probe.port !== readDiscoveryPort({})) return probe.port
    }
}

// A request to a hub, sent with a bearer token: JSON in, the raw response out.
export type HubRequest = (method: string, path: string, body?: unknown) => Promise<Response>

export function requestAs(port: number, token: string): HubRequest {
    return (method, path, body) => fetch('https://127.0.0.1:' + port + path, {
        method,
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body)
    })
}

export type QuestionType = 'MCQ' | 'SPEED'

// Questions of a new theme, created by the real API, one for each type given, in that order: the title ends with the number of the question, the correct answer is Paris
// (the first proposition of a MCQ).
export async function createQuestions(request: HubRequest, types: QuestionType[], timeLimit: number): Promise<string[]> {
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
export async function createTenQuestions(request: HubRequest, type: QuestionType = 'SPEED', timeLimit = 30): Promise<string[]> {
    return await createQuestions(request, Array<QuestionType>(10).fill(type), timeLimit)
}

// The media of a question uploaded by the real API (US-016 CA-1 and CA-2), with the token given.
export function uploadAs(port: number, token: string, questionId: string, type: string, file: Buffer, mimeType: string): Promise<Response> {
    const form = new FormData()
    form.append('type', type)
    form.append('file', new Blob([new Uint8Array(file)], { type: mimeType }), 'media')
    return fetch('https://127.0.0.1:' + port + '/api/v1/questions/' + questionId + '/media', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: form })
}

export const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])

export const WAV = Buffer.concat([Buffer.from('RIFF'), Buffer.from([4, 0, 0, 0]), Buffer.from('WAVE'), Buffer.from([1, 2, 3, 4])])

// Any message that gives the cause the system gives: a non-empty cause after the prefix.
export const STARTUP_FAILURE = /^Server starting failed: \S/m

// A stack trace of an uncaught error: the refusal is a message, not a crash.
const STACK_TRACE = /\n\s+at /
