import { mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { JOURNAL_DIRECTORY, startHubOnFreePort, TEST_TIMEOUT_MS, useHubWorkDirectory, WAIT_MS, workDirectory } from './test-support/hub-process'

// US-022 CA-13, CA-29 and CA-30 on the real process: the journals that are more than 30 days old go before the hub listens.
useHubWorkDirectory()

const DAY_MS = 86_400_000
const logs = () => join(workDirectory, JOURNAL_DIRECTORY)

function leaveInLogs(name: string, daysOld: number): void {
    mkdirSync(logs(), { recursive: true })
    writeFileSync(join(logs(), name), '{}\n')
    const written = new Date(Date.now() - daysOld * DAY_MS)
    utimesSync(join(logs(), name), written, written)
}

// The file of this start is the one that the test did not leave.
function journalOfThisStart(left: string[]): Record<string, unknown>[] {
    const [name, ...others] = readdirSync(logs()).filter(file => !left.includes(file))
    if (name === undefined || others.length > 0) throw new Error('Expected one journal of this start, found: ' + [name, ...others].join(', '))
    return readFileSync(join(logs(), name), 'utf8').split('\n').filter(line => line !== '').map(line => JSON.parse(line) as Record<string, unknown>)
}

const cleanups = (lines: Record<string, unknown>[]) => lines.filter(line => line.event === 'LOGS_CLEANUP_DONE')

describe('the cleanup of the journals at the start of the hub', () => {
    it('US-022/CA-13 deletes the journals of more than 30 days and leaves the recent ones and every other file', async () => {
        leaveInLogs('hub-2026-11-01T19-00-00Z.log', 45)
        leaveInLogs('hub-2026-12-29T19-00-00Z.log', 5)
        leaveInLogs('notes.txt', 90)

        await startHubOnFreePort()

        expect(readdirSync(logs())).toEqual(expect.arrayContaining(['hub-2026-12-29T19-00-00Z.log', 'notes.txt']))
        expect(readdirSync(logs())).not.toContain('hub-2026-11-01T19-00-00Z.log')
    }, TEST_TIMEOUT_MS)

    it('US-022/CA-29 writes LOGS_CLEANUP_DONE with deleted_count in the file of this start, before HUB_STARTED, and on the console', async () => {
        leaveInLogs('hub-2026-11-01T19-00-00Z.log', 45)
        leaveInLogs('hub-2026-11-02T19-00-00Z.log', 44)

        const { hub } = await startHubOnFreePort()

        await vi.waitFor(() => {
            const lines = journalOfThisStart([])
            expect(cleanups(lines)).toEqual([expect.objectContaining({ level: 'INFO', event: 'LOGS_CLEANUP_DONE', deleted_count: 2 })])
            const events = lines.map(line => line.event)
            expect(events.indexOf('LOGS_CLEANUP_DONE')).toBeLessThan(events.indexOf('HUB_STARTED'))
            expect(hub.standardOutput()).toContain('"event":"LOGS_CLEANUP_DONE"')
        }, { timeout: WAIT_MS, interval: 50 })
    }, TEST_TIMEOUT_MS)

    it('US-022/CA-30 writes deleted_count 0 when nothing is old, even when the logs directory did not exist', async () => {
        await startHubOnFreePort()

        await vi.waitFor(() => expect(cleanups(journalOfThisStart([]))).toEqual([
            expect.objectContaining({ level: 'INFO', event: 'LOGS_CLEANUP_DONE', deleted_count: 0 })
        ]), { timeout: WAIT_MS, interval: 50 })
    }, TEST_TIMEOUT_MS)
})
