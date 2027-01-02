import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { exitOf, journalFiles, journalLines, JOURNAL_DIRECTORY, refusedHub, startHubOnFreePort, TEST_TIMEOUT_MS, useHubWorkDirectory, WAIT_MS, workDirectory, type Hub } from './test-support/hub-process'

// US-022 CA-11, CA-12, CA-14, CA-34 and CA-35 on the real process: the journal of a start of the hub, in a file of its working directory.
useHubWorkDirectory()

const CRASH_IMPORT = '--import=' + pathToFileURL(resolve(__dirname, 'test-support/crash-after-start.mjs')).href
const FILE_NAME = /^hub-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.log$/

const journalOfConsole = (hub: Hub) => hub.standardOutput().split(/\r?\n/).filter(line => line.startsWith('{')).map(line => JSON.parse(line) as Record<string, unknown>)
const events = (lines: Record<string, unknown>[]) => lines.filter(line => line.event !== undefined).map(line => line.event)

describe('the journal file of a hub start', () => {
    it('US-022/CA-11 CA-12 makes one file of the UTC time of the start in logs/, with the lines of the console', async () => {
        const before = Date.now()
        const { hub, port } = await startHubOnFreePort()
        await fetch('https://127.0.0.1:' + port + '/api/v1/health')

        const [name] = journalFiles()
        expect(journalFiles()).toHaveLength(1)
        expect(name).toMatch(FILE_NAME)
        // The name is the second of the start, in UTC, with dashes in place of the colons.
        const started = Date.parse(name!.slice(4, 14) + 'T' + name!.slice(15, 17) + ':' + name!.slice(18, 20) + ':' + name!.slice(21, 23) + 'Z')
        expect(started).toBeGreaterThanOrEqual(before - 1000)
        expect(started).toBeLessThanOrEqual(Date.now())
        await vi.waitFor(() => {
            expect(journalLines()).toEqual(journalOfConsole(hub))
            expect(events(journalLines())).toContain('HTTP_RESPONSE')
        }, { timeout: WAIT_MS, interval: 50 })
    }, TEST_TIMEOUT_MS)

    it('US-022/CA-11 makes a new file at each start, and keeps the file of the previous one', async () => {
        const first = await startHubOnFreePort()
        const [firstFile] = journalFiles()
        first.hub.child.kill()
        await exitOf(first.hub)
        await new Promise(done => setTimeout(done, 1100))

        await startHubOnFreePort()

        expect(journalFiles()).toHaveLength(2)
        expect(journalFiles()).toContain(firstFile)
    }, TEST_TIMEOUT_MS)

    it('US-022/CA-11 makes no file for a start that the checks of the hub refuse', async () => {
        await refusedHub({ SQLITE_DB_PATH: ' ' })

        expect(readdirSync(workDirectory)).not.toContain(JOURNAL_DIRECTORY)
    }, TEST_TIMEOUT_MS)

    it('US-022/CA-34 says when the hub listens, with its version and its port', async () => {
        const { port } = await startHubOnFreePort()
        const version = (JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8')) as { version: string }).version

        await vi.waitFor(() => expect(journalLines().filter(line => line.event === 'HUB_STARTED')).toEqual([
            expect.objectContaining({ level: 'INFO', event: 'HUB_STARTED', version, port })
        ]), { timeout: WAIT_MS, interval: 50 })
    }, TEST_TIMEOUT_MS)

    it('US-022/CA-14 goes on, with one ERROR on the console that gives the cause, when `logs` is a file', async () => {
        writeFileSync(join(workDirectory, JOURNAL_DIRECTORY), 'not a directory')

        const { hub, port } = await startHubOnFreePort()

        expect((await fetch('https://127.0.0.1:' + port + '/api/v1/health')).status).toBe(200)
        const failures = journalOfConsole(hub).filter(line => line.event === 'LOGS_FILE_ERROR')
        expect(failures).toEqual([expect.objectContaining({ level: 'ERROR', event: 'LOGS_FILE_ERROR', error: expect.stringMatching(/EEXIST|ENOTDIR/) as unknown })])
        expect(events(journalOfConsole(hub))).toContain('HUB_STARTED')
        expect(readFileSync(join(workDirectory, JOURNAL_DIRECTORY), 'utf8')).toBe('not a directory')
    }, TEST_TIMEOUT_MS)

    it('US-022/CA-35 writes HUB_CRASHED with the message and the stack before the hub stops as it does today', async () => {
        const { hub } = await startHubOnFreePort({ NODE_OPTIONS: CRASH_IMPORT, CRASH_AFTER_START: 'the hub broke' })

        expect(await exitOf(hub)).toEqual({ code: 1, signal: null })
        expect(hub.errors()).toContain('Error: the hub broke')
        const [crash, ...others] = journalLines().filter(line => line.event === 'HUB_CRASHED')
        expect(others).toEqual([])
        const cause = crash!.err as { message: string, stack: string }
        expect(crash).toEqual(expect.objectContaining({ level: 'ERROR' }))
        expect(cause.message).toBe('the hub broke')
        expect(cause.stack).toContain('the hub broke')
        expect(journalLines().at(-1)).toEqual(crash)
    }, TEST_TIMEOUT_MS)
})
