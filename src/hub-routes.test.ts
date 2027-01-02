import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import Database from 'better-sqlite3'
import jwt from 'jsonwebtoken'
import { createSocket } from 'node:dgram'
import { join, resolve } from 'node:path'
import { request as httpRequest } from 'node:https'
import { WebSocket } from 'ws'
import { rawDataToString } from './websocket/raw-data-to-string'
import { heldUdpPort } from './test-support/held-udp-port'
import { signedToken } from './test-support/signed-token'
import { describe, expect, it, vi } from 'vitest'
import { JWT_SECRET, WAIT_MS, TEST_TIMEOUT_MS, workDirectory, useHubWorkDirectory, filesOfWorkDirectory, startHubOnFreePort, withRequestedPortsRecorded, requestedPortsFile, requestedDiscoveryPorts, FIRST_NON_LOOPBACK_IPV4, NO_NON_LOOPBACK_IPV4, seedAccounts, refusedHub, SQLITE_DB_PATH_REFUSAL, freeUdpPort, requestAs, createQuestions, createTenQuestions, uploadAs, JPEG, WAV, type Hub, type HubRequest, type QuestionType } from './test-support/hub-process'

useHubWorkDirectory()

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

        const response = await fetch('https://127.0.0.1:' + port + '/api/v1/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ADMIN) })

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
    const login = await fetch('https://127.0.0.1:' + port + '/api/v1/token', {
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
        const socket = new WebSocket('wss://127.0.0.1:' + port + '/ws')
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
        const socket = new WebSocket('wss://127.0.0.1:' + port + '/ws')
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

// US-021/CA-10 and CA-13 on the real process: index.ts gives the WebSocket route the decoder that reads the role of a real token. The buzzer of the seed renews the token
// that the hub gave it, which is accepted, then sends one signed by the hub for the same subject with the role of the admin.
describe('hub token renewal (US-021)', () => {
    it('US-021/CA-10 and CA-13 renews the token of a buzzer with a token of its role, then refuses one of another role by TOKEN_MISMATCH and closes it in 4001', async () => {
        const { port } = await startSeededHub('3600')
        const token = await buzzerToken(port)
        const { sub } = jwt.decode(token) as { sub: string }
        const promoted = jwt.sign({ sub, role: 'admin' }, JWT_SECRET, { algorithm: 'HS256', expiresIn: 3600 })
        const socket = new WebSocket('wss://127.0.0.1:' + port + '/ws')
        const answers: string[] = []
        socket.on('message', data => {
            const { type, code } = JSON.parse(rawDataToString(data)) as { type: string, code?: string }
            answers.push(code ?? type)
        })
        // The hub reads the frames of a socket in order: each renewal is sent once the message before it is answered.
        const sendWhenAnswered = async (count: number, message: object) => {
            await vi.waitFor(() => expect(answers).toHaveLength(count), { timeout: WAIT_MS, interval: 50 })
            socket.send(JSON.stringify(message))
        }
        const closing = new Promise<string>((resolve, reject) => {
            socket.once('close', (code, reason) => resolve(code + ' ' + reason.toString()))
            socket.once('error', reject)
        })
        socket.once('open', () => socket.send(JSON.stringify({ type: 'auth', token })))

        await sendWhenAnswered(1, { type: 'auth_refresh', token })
        await sendWhenAnswered(2, { type: 'auth_refresh', token: promoted })

        await expect(closing).resolves.toBe('4001 Invalid token.')
        expect(answers).toEqual(['auth_success', 'auth_success', 'TOKEN_MISMATCH'])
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

        const response = await fetch('https://127.0.0.1:' + port + '/api/v1/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ADMIN) })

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

// US-009/CA-5, CA-7 and CA-8 on the real process: forged tokens are sent over a real WebSocket to a hub that verifies them for real. Each of them names the
// buzzer of the seed, taken from a token that the hub gave and accepts: the subject is known, so that the verification of the token is the only thing that can refuse it.
describe('hub WebSocket authentication with a forged token', () => {
    // What the hub answers first to a client that authenticates with the token: the type of its message, or the code and the reason of the closing.
    async function firstAnswer(port: number, token: string): Promise<string> {
        const socket = new WebSocket('wss://127.0.0.1:' + port + '/ws')
        socket.once('open', () => socket.send(JSON.stringify({ type: 'auth', token })))
        try {
            return await new Promise<string>((resolve, reject) => {
                socket.once('message', data => resolve((JSON.parse(rawDataToString(data)) as { type: string }).type))
                socket.once('close', (code, reason) => resolve(code + ' ' + reason.toString()))
                socket.once('error', reject)
            })
        } finally {
            socket.close()
        }
    }

    it('US-009/CA-5, CA-7 and CA-8 accepts the token the hub gave, closes a token altered, signed otherwise or not signed in 4001, and an expired one in 4002', async () => {
        const { port } = await startSeededHub('3600')
        const genuine = await buzzerToken(port)
        const [header, , signature] = genuine.split('.')
        const { sub, role } = jwt.decode(genuine) as { sub: string, role: string }
        const claims = { sub, role }
        const alteredClaims = Buffer.from(JSON.stringify({ ...jwt.decode(genuine) as object, role: 'admin' })).toString('base64url')
        const tokens = {
            genuine,
            altered: [header, alteredClaims, signature].join('.'),
            otherSecret: jwt.sign(claims, 'o'.repeat(32), { algorithm: 'HS256', expiresIn: 3600 }),
            unsigned: jwt.sign(claims, null, { algorithm: 'none', expiresIn: 3600 }),
            otherAlgorithm: jwt.sign(claims, JWT_SECRET, { algorithm: 'HS512', expiresIn: 3600 }),
            expired: jwt.sign(claims, JWT_SECRET, { algorithm: 'HS256', expiresIn: -1 })
        }

        const answers: Record<string, string> = {}
        for (const [name, token] of Object.entries(tokens)) answers[name] = await firstAnswer(port, token)

        expect(answers).toEqual({
            genuine: 'auth_success',
            altered: '4001 Invalid token.',
            otherSecret: '4001 Invalid token.',
            unsigned: '4001 Invalid token.',
            otherAlgorithm: '4001 Invalid token.',
            expired: '4002 Token expired.'
        })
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
    return () => fetch('https://127.0.0.1:' + port + route.path, { method: route.method, headers, body: route.hasBody ? '{}' : undefined })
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
        const holder = await heldUdpPort()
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
        const opened = Array.from({ length: attempts - 1 }, () => new WebSocket('wss://127.0.0.1:' + port + '/ws'))
        try {
            await Promise.all(opened.map(socket => new Promise<void>((open, fail) => { socket.once('open', () => open()); socket.once('error', fail) })))
            // Tried once the others are open: the handshakes of connections opened together may end in another order.
            const last = new WebSocket('wss://127.0.0.1:' + port + '/ws')
            opened.push(last)
            return await new Promise<number>((closed, fail) => { last.once('close', code => closed(code)); last.once('error', fail) })
        } finally {
            opened.forEach(socket => socket.close())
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
        const sockets = Array.from({ length: 3 }, () => new WebSocket('wss://127.0.0.1:' + port + '/ws'))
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
        return () => fetch('https://127.0.0.1:' + port + '/api/v1/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'an-admin-password-1' }) })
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
        return (method, path, init = {}) => fetch('https://127.0.0.1:' + port + path, {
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
        return fetch('https://127.0.0.1:' + port + '/api/v1/themes', { headers: { Authorization: 'Bearer ' + token } })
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
        return () => fetch('https://127.0.0.1:' + port + UNKNOWN_URL)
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

// US-020 on the real process, started in a folder that is not the root of the repository (startHub runs it from a temporary directory):
// the version comes from the package.json file beside src/, found from the module and not from the working directory, and is read without a WARN.
// The rules on the body, the Content-Type and the 405 are proved on the assembled server by health-routes-server.test.ts.
describe('hub health (US-020)', () => {
    const REPOSITORY_ROOT = resolve(__dirname, '..')
    const PACKAGE_VERSION = (JSON.parse(readFileSync(join(REPOSITORY_ROOT, 'package.json'), 'utf8')) as { version: string }).version

    async function startHealthHub(): Promise<{ hub: Hub, url: string }> {
        const { hub, port } = await startHubOnFreePort()
        return { hub, url: 'https://127.0.0.1:' + port + '/api/v1/health' }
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
describe('hub deletion of a quiz that keeps its finished games (US-008 CA-36 to CA-42, US-010 CA-52)', () => {
    const STATUS_OF_A_GAME = 'UPDATE T_GAME_GAM SET GAM_STATUS = ? WHERE GAM_ID = ?'
    const ANSWER_OF_A_GAME = "INSERT INTO T_GAME_ANSWER_GAA (GAA_ID, GAA_GAME_ID, GAA_QUESTION_ID, GAA_PARTICIPANT_ORDER, GAA_ANSWER, GAA_TIME_MS, GAA_CREATED_AT) VALUES ('019d9a00-0000-7000-8000-0000000000b1', ?, ?, 1, 'A', 3100, '2026-11-29T10:00:32.000Z')"

    // The game gets the status and an answer to the question, written in the database file of the running hub.
    function finish(gameId: string, status: string, questionId: string): void {
        const database = new Database(join(workDirectory, 'hub.db'))
        database.prepare(ANSWER_OF_A_GAME).run(gameId, questionId)
        database.prepare(STATUS_OF_A_GAME).run(status, gameId)
        database.close()
    }

    async function startWithAQuizAndItsGame(): Promise<{ request: HubRequest, upload: (questionId: string) => Promise<Response>, ids: string[], quizId: string, gameId: string }> {
        const { port, token } = await startHubForAdmin({})
        const request = requestAs(port, token)
        const ids = await createQuestions(request, Array<QuestionType>(10).fill('MCQ'), 30)
        const quiz = await (await request('POST', '/api/v1/quizzes', { name: 'Culture générale', question_ids: ids })).json() as { id: string }
        const game = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Alice', 'Bob'] })).json() as { id: string }
        return { request, upload: questionId => uploadAs(port, token, questionId, 'image', JPEG, 'image/jpeg'), ids, quizId: quiz.id, gameId: game.id }
    }

    it('US-008/CA-38 and US-010/CA-52 refuses with 403 QUIZ_IN_USE to delete the quiz of the active game, and keeps the quiz and the game', async () => {
        const { request, quizId, gameId } = await startWithAQuizAndItsGame()

        const refused = await request('DELETE', '/api/v1/quizzes/' + quizId)
        const quiz = await request('GET', '/api/v1/quizzes/' + quizId)
        const game = await request('GET', '/api/v1/games/' + gameId)

        expect([refused.status, await refused.json()]).toEqual([403, { status: 403, error: 'QUIZ_IN_USE', message: 'Cannot delete this quiz: it is referenced by an active game.' }])
        expect([quiz.status, game.status]).toEqual([200, 200])
    }, TEST_TIMEOUT_MS)

    it('US-008/CA-35a, US-005/CA-43a, US-007/CA-19a and US-016/CA-14a refuses with 409 to change the quiz, a question or a media of the active game, and accepts once the game is deleted', async () => {
        const { request, upload, ids, quizId, gameId } = await startWithAQuizAndItsGame()
        const question = { type: 'MCQ', theme_id: (await (await request('GET', '/api/v1/questions/' + ids[0])).json() as { theme_id: string }).theme_id, title: 'Quelle est la capitale de la France ?', correct_answer: 'Paris', choices: ['Paris', 'Lyon', 'Nice', 'Lille'], level: 1, time_limit: 30, points: 10 }
        const change = async () => {
            const answers = [
                await request('PUT', '/api/v1/quizzes/' + quizId, { name: 'Culture révisée', question_ids: ids }),
                await request('PUT', '/api/v1/questions/' + ids[0], question),
                await request('PATCH', '/api/v1/questions/' + ids[0], { points: 20 }),
                await upload(ids[0] ?? '')
            ]
            return Promise.all(answers.map(async answer => [answer.status, (await answer.json() as { error?: string }).error]))
        }

        const refused = await change()
        await request('DELETE', '/api/v1/games/' + gameId)
        const accepted = await change()

        expect(refused).toEqual([[409, 'QUIZ_IN_USE'], [409, 'QUESTION_IN_GAME'], [409, 'QUESTION_IN_GAME'], [409, 'QUESTION_IN_GAME']])
        expect(accepted).toEqual(Array(4).fill([200, undefined]))
    }, TEST_TIMEOUT_MS)

    it('US-008/CA-36, CA-39 and US-013/CA-21 deletes with 204 and no body a quiz whose only game is finished, and still gives the results of the game, every question of the quiz included, but starts no new game on it', async () => {
        const { request, ids, quizId, gameId } = await startWithAQuizAndItsGame()
        finish(gameId, 'COMPLETED', ids[0] ?? '')

        const deleted = await request('DELETE', '/api/v1/quizzes/' + quizId)
        const quiz = await request('GET', '/api/v1/quizzes/' + quizId)
        const results = await request('GET', '/api/v1/games/' + gameId + '/results')
        const replayed = await request('POST', '/api/v1/games', { quiz_id: quizId, participants: ['Alice'] })

        expect([deleted.status, await deleted.text()]).toEqual([204, ''])
        expect([quiz.status, results.status]).toEqual([404, 200])
        expect([replayed.status, (await replayed.json() as { error: string }).error]).toEqual([404, 'QUIZ_NOT_FOUND'])
        expect((await results.json() as { questions: { question_id: string }[] }).questions.map(question => question.question_id)).toEqual(ids)
    }, TEST_TIMEOUT_MS)

    it('US-010/CA-15, CA-47 and US-005/CA-44a names the deleted quiz in the list of the games, keeps its questions as long as its game, then frees them with the game', async () => {
        const { request, ids, quizId, gameId } = await startWithAQuizAndItsGame()
        finish(gameId, 'COMPLETED', ids[0] ?? '')
        await request('DELETE', '/api/v1/quizzes/' + quizId)

        const games = await (await request('GET', '/api/v1/games')).json() as { data: { id: string, quiz_name: string }[] }
        const kept = await request('DELETE', '/api/v1/questions/' + ids[1])
        const game = await request('DELETE', '/api/v1/games/' + gameId)
        const freed = await request('DELETE', '/api/v1/questions/' + ids[1])

        expect(games.data).toMatchObject([{ id: gameId, quiz_name: 'Culture générale' }])
        expect([kept.status, (await kept.json() as { error: string }).error]).toEqual([409, 'QUESTION_IN_GAME'])
        expect([game.status, freed.status]).toEqual([204, 204])
    }, TEST_TIMEOUT_MS)

    it('US-008/decision 175 keeps the quiz when it cannot be hidden, and answers the standard 500', async () => {
        const { request, ids, quizId, gameId } = await startWithAQuizAndItsGame()
        finish(gameId, 'COMPLETED', ids[0] ?? '')
        const database = new Database(join(workDirectory, 'hub.db'))
        database.prepare("CREATE TRIGGER T_QUIZ_REFUSES_UPDATE BEFORE UPDATE ON T_QUIZ_QUZ BEGIN SELECT RAISE(ABORT, 'refused'); END").run()
        database.close()

        const failed = await request('DELETE', '/api/v1/quizzes/' + quizId)
        const quiz = await request('GET', '/api/v1/quizzes/' + quizId)

        expect([failed.status, (await failed.json() as { error: string }).error]).toEqual([500, 'INTERNAL_SERVER_ERROR'])
        expect(quiz.status).toBe(200)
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
        const read = (url: string, bearer?: string) => fetch('https://127.0.0.1:' + port + url, { headers: bearer === undefined ? {} : { Authorization: 'Bearer ' + bearer } })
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
        const read = (filename: string) => fetch('https://127.0.0.1:' + port + '/uploads/questions/' + filename, { headers: { Authorization: 'Bearer ' + token } })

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
    return fetch('https://127.0.0.1:' + port + '/api/v1/sounds', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: form })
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
        const read = (bearer: string) => fetch('https://127.0.0.1:' + port + sound.url, { headers: { Authorization: 'Bearer ' + bearer } })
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
    const ANSWER_OF_A_GAME = "INSERT INTO T_GAME_ANSWER_GAA (GAA_ID, GAA_GAME_ID, GAA_QUESTION_ID, GAA_PARTICIPANT_ORDER, GAA_ANSWER, GAA_TIME_MS, GAA_CREATED_AT) VALUES ('019d9a00-0000-7000-8000-0000000000b1', ?, ?, 1, 'A', 3100, '2026-11-29T10:00:32.000Z')"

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

    // The quiz of an active game cannot be updated (US-008 CA-35a): the game is finished, in the database file of the running hub.
    function complete(gameId: string): void {
        const database = new Database(join(workDirectory, 'hub.db'))
        database.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'COMPLETED' WHERE GAM_ID = ?").run(gameId)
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
        complete(game.id)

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
