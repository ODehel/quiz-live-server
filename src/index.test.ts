import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { freePort } from './test-support/hub-on-free-port'
import { heldUdpPort } from './test-support/held-udp-port'
import { filePermissionsSkipReason } from './test-support/file-permissions'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LOOPBACK_ONLY_NETWORK, REQUESTED_PORTS_IMPORT, DEFAULT_PORT, MAX_PORT, WAIT_MS, TEST_TIMEOUT_MS, workDirectory, hubs, useHubWorkDirectory, startHub, filesOfWorkDirectory, killProcessTree, exitOf, canConnect, waitUntilListening, waitForStandardOutput, startHubOnFreePort, withRequestedPortsRecorded, requestedPortsFile, requestedPorts, requestedDiscoveryPorts, waitForBoundPort, FIRST_NON_LOOPBACK_IPV4, NO_NON_LOOPBACK_IPV4, startupLines, waitForStartupAnnouncement, secondsOfDay, isInWindow, writeEnvFilePort, anotherPortThan, seedAccounts, expectRefusedWithoutListening, STARTUP_FAILURE, SQLITE_DB_PATH_REFUSAL, freeUdpPort, type Hub } from './test-support/hub-process'

useHubWorkDirectory()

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
        const held = await heldUdpPort()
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
