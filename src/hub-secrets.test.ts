import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import { JWT_SECRET, journalText, KEY_FILE, refusedHub, requestAs, seedAccounts, startHubOnFreePort, TEST_TIMEOUT_MS, useHubWorkDirectory, WAIT_MS, workDirectory, type Hub } from './test-support/hub-process'
import { signedToken } from './test-support/signed-token'

// US-022 CA-32 and US-024 CA-15 on the real process, whose console holds every line of its journal: no secret that the hub receives, makes or reads is on it.
// Spec tests: they are born green, and each was mutated before the commit (see the PR). The journal of the WebSocket has its own (ws-journal-hub.test.ts).
useHubWorkDirectory()

const PASSWORD = 'an-admin-password-1'
const WRONG_PASSWORD = 'a-password-of-another-site'

// The signature is the part of a token that makes it usable: a line that holds the token, whole or cut, is found by it.
const signatureOf = (token: string) => token.split('.')[2]!

// An HTTP answer is sent before its line is written: the journal is read once it holds the line of every request.
async function waitForAnswersInTheJournal(hub: Hub, count: number): Promise<void> {
    await vi.waitFor(() => expect(hub.standardOutput().match(/"event":"HTTP_RESPONSE"/g)).toHaveLength(count), { timeout: WAIT_MS, interval: 50 })
}

describe('the secrets and the journal of the HTTP requests', () => {
    // The database of the hub, opened beside it by the test.
    function onDatabase<T>(work: (database: Database.Database) => T): T {
        const database = new Database(join(workDirectory, 'hub.db'))
        try {
            return work(database)
        } finally {
            database.close()
        }
    }

    it('US-022/CA-32 writes no password, password hash, token nor JWT_SECRET, whether the request succeeds, is refused or fails', async () => {
        seedAccounts(join(workDirectory, 'hub.db'))
        const hash = onDatabase(database => database.prepare("SELECT USR_HASH_PASSWORD FROM T_USER_USR WHERE USR_LOGIN = 'admin'").pluck().get()) as string
        const { hub, port } = await startHubOnFreePort()
        const login = (body: string) => fetch('https://127.0.0.1:' + port + '/api/v1/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
        const credentials = (password: string) => JSON.stringify({ username: 'admin', password })
        const forged = signedToken('f'.repeat(32), 'admin')

        const accepted = await login(credentials(PASSWORD))
        const { token } = await accepted.json() as { token: string }
        const answers = [
            accepted,
            await login(credentials(WRONG_PASSWORD)),
            await login(credentials(PASSWORD).slice(0, -1)),
            await requestAs(port, token)('GET', '/api/v1/themes'),
            await requestAs(port, token)('GET', '/api/v1/unknown'),
            await requestAs(port, forged)('GET', '/api/v1/themes')
        ]
        onDatabase(database => database.exec('DROP TABLE T_USER_USR'))
        answers.push(await login(credentials(PASSWORD)))

        expect(answers.map(answer => answer.status)).toEqual([200, 401, 400, 200, 404, 401, 500])
        await waitForAnswersInTheJournal(hub, answers.length)
        // The lines most likely to carry a secret are there: the refused login, and the error of the one that failed.
        expect(hub.console()).toContain('Authentication failed')
        expect(hub.console()).toContain('no such table: T_USER_USR')
        const secrets = { PASSWORD, WRONG_PASSWORD, hash, token: signatureOf(token), forged: signatureOf(forged), JWT_SECRET }
        expect(Object.entries(secrets).filter(([, secret]) => hub.console().includes(secret)).map(([name]) => name)).toEqual([])
        // The file of the journal (US-022 CA-11) holds the same lines, so the same absence (CA-32).
        await vi.waitFor(() => expect(journalText()).toContain('no such table: T_USER_USR'), { timeout: WAIT_MS, interval: 50 })
        expect(Object.entries(secrets).filter(([, secret]) => journalText().includes(secret)).map(([name]) => name)).toEqual([])
    }, TEST_TIMEOUT_MS)
})

describe('the private key of the hub', () => {
    const keyLines = (pem: string) => pem.split(/\r?\n/).filter(line => line !== '' && !line.startsWith('-----'))
    const keyLinesIn = (text: string, pem: string) => keyLines(pem).filter(line => text.includes(line))

    it('US-024/CA-15 is neither in the journal nor in an answer', async () => {
        const key = readFileSync(join(workDirectory, KEY_FILE), 'utf8')
        const { hub, port } = await startHubOnFreePort()
        const request = requestAs(port, signedToken(JWT_SECRET, 'admin'))

        const answers = [await request('GET', '/api/v1/certificate/fingerprint'), await request('GET', '/api/v1/health'), await request('GET', '/api/v1/unknown')]

        expect(answers.map(answer => answer.status)).toEqual([200, 200, 404])
        await waitForAnswersInTheJournal(hub, answers.length)
        const sent = await Promise.all(answers.map(async answer => JSON.stringify([...answer.headers]) + await answer.text()))
        expect(keyLines(key)).not.toEqual([])
        expect(keyLinesIn(hub.console() + sent.join(''), key)).toEqual([])
        expect(keyLinesIn(journalText(), key)).toEqual([])
    }, TEST_TIMEOUT_MS)

    it('US-024/CA-15 is not in the message of a hub that refuses to start because it cannot read it', async () => {
        const unreadable = readFileSync(join(workDirectory, KEY_FILE), 'utf8').replace(/-----END.*/, '')
        writeFileSync(join(workDirectory, KEY_FILE), unreadable)

        const hub = await refusedHub({})

        expect(hub.errors()).toContain(KEY_FILE)
        expect(keyLines(unreadable)).not.toEqual([])
        expect(keyLinesIn(hub.console(), unreadable)).toEqual([])
    }, TEST_TIMEOUT_MS)
})
