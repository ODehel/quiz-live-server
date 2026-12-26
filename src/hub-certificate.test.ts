import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, inject, it } from 'vitest'
import { CERTIFICATE_DIRECTORY, CERTIFICATE_FILE, exitOf, filesOfWorkDirectory, JWT_SECRET, KEY_FILE, killProcessTree, refusedHub, requestAs, startHubOnFreePort, TEST_TIMEOUT_MS, startupLines, useHubWorkDirectory, waitForStandardOutput, workDirectory } from './test-support/hub-process'
import { signedToken } from './test-support/signed-token'

// US-024 on the real process: `npm start` makes the certificate of the hub, or reuses it, or refuses to start. The rules of the files are
// proved by src/infrastructure/disk-hub-certificate.test.ts, and what the hub does in TLS by src/quiz-server.test.ts.
useHubWorkDirectory()

const pathOf = (file: string) => join(workDirectory, file)
const contentOf = (file: string) => readFileSync(pathOf(file), 'utf8')

describe('the certificate of the hub at startup', () => {
    it('US-024/CA-1 makes a certificate and its key in the directory tls when it has none, then listens in TLS', async () => {
        rmSync(pathOf(CERTIFICATE_DIRECTORY), { recursive: true })

        const { hub } = await startHubOnFreePort()

        expect(readdirSync(pathOf(CERTIFICATE_DIRECTORY)).sort()).toEqual(['hub-cert.pem', 'hub-key.pem'])
        expect(hub.console()).not.toContain('PRIVATE KEY')
    }, TEST_TIMEOUT_MS)

    it('US-024/CA-2 keeps the certificate that it made when it starts again', async () => {
        rmSync(pathOf(CERTIFICATE_DIRECTORY), { recursive: true })
        const { hub: first } = await startHubOnFreePort()
        const made = [contentOf(KEY_FILE), contentOf(CERTIFICATE_FILE)]
        killProcessTree(first)
        await exitOf(first)

        await startHubOnFreePort()

        expect([contentOf(KEY_FILE), contentOf(CERTIFICATE_FILE)]).toEqual(made)
    }, TEST_TIMEOUT_MS)

    it('US-024/CA-3 refuses to start with a key without its certificate: exit code 1, the missing file named, nothing listens, no file written', async () => {
        const key = contentOf(KEY_FILE)
        rmSync(pathOf(CERTIFICATE_FILE))

        const hub = await refusedHub({})

        expect(hub.errors()).toContain(CERTIFICATE_FILE + ' is missing.')
        expect(readdirSync(pathOf(CERTIFICATE_DIRECTORY))).toEqual(['hub-key.pem'])
        expect(contentOf(KEY_FILE)).toBe(key)
        expect(filesOfWorkDirectory()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it('US-024/CA-4 refuses to start when tls is not a directory', async () => {
        rmSync(pathOf(CERTIFICATE_DIRECTORY), { recursive: true })
        writeFileSync(pathOf(CERTIFICATE_DIRECTORY), '')

        const hub = await refusedHub({})

        // Windows names the directory that it cannot create, Linux the key that it cannot read in it.
        expect(hub.errors()).toContain(CERTIFICATE_DIRECTORY)
        expect(filesOfWorkDirectory()).toEqual([])
    }, TEST_TIMEOUT_MS)

    it('US-024/CA-16 reports only the DISCOVERY_PORT error when the certificate is refused too', async () => {
        rmSync(pathOf(CERTIFICATE_FILE))

        const hub = await refusedHub({ DISCOVERY_PORT: 'abc' })

        expect(hub.errors()).toContain('DISCOVERY_PORT')
        expect(hub.errors()).not.toContain('hub-cert.pem')
    }, TEST_TIMEOUT_MS)

    it.each([
        ['empty', ''],
        ['in a directory that does not exist', join('no-such-directory', 'hub.db')]
    ])('US-024/CA-16 reports only the certificate error when SQLITE_DB_PATH is %s too', async (_name, databasePath) => {
        rmSync(pathOf(CERTIFICATE_FILE))

        const hub = await refusedHub({ SQLITE_DB_PATH: databasePath })

        expect(hub.errors()).toContain('hub-cert.pem is missing.')
        expect(hub.errors()).not.toMatch(/SQLITE_DB_PATH|database/)
    }, TEST_TIMEOUT_MS)

    it('US-024/CA-11 writes the fingerprint of its certificate on the standard output, after the line that says where it listens', async () => {
        const { hub } = await startHubOnFreePort()
        await waitForStandardOutput(hub, inject('hubCertificate').fingerprint)

        const lines = startupLines(hub)
        const listening = lines.findIndex(line => line.includes('istening on https://'))
        expect(listening).toBeGreaterThanOrEqual(0)
        expect(lines.findIndex(line => line.includes(inject('hubCertificate').fingerprint))).toBeGreaterThan(listening)
    }, TEST_TIMEOUT_MS)

    it('US-024/CA-9 answers the admin, on the real process, with the fingerprint of the certificate of its directory', async () => {
        const { port } = await startHubOnFreePort()

        const response = await requestAs(port, signedToken(JWT_SECRET, 'admin'))('GET', '/api/v1/certificate/fingerprint')

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ fingerprint: inject('hubCertificate').fingerprint })
    }, TEST_TIMEOUT_MS)
})
