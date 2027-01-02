import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { startHubOnFreePort, TEST_TIMEOUT_MS, useHubWorkDirectory } from './test-support/hub-process'

// US-022 CA-5 to CA-8 on the real process. Spec tests: they are born green, the wiring being written with the logger (see the PR).
useHubWorkDirectory()

const SOURCE = resolve(__dirname)
const JOURNAL_LOGGER = join(SOURCE, 'common', 'journal-logger.ts')

function productionFiles(directory: string): string[] {
    return readdirSync(directory).flatMap(name => {
        const path = join(directory, name)
        if (statSync(path).isDirectory()) return name === 'test-support' ? [] : productionFiles(path)
        return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : []
    })
}

describe('the lines of the journal of the hub (US-022, CA-5 to CA-8)', () => {
    it('CA-5 has a single pino logger: no production file but the factory calls pino()', () => {
        const callers = productionFiles(SOURCE).filter(path => /\bpino\s*\(/.test(readFileSync(path, 'utf8'))).map(path => relative(SOURCE, path))
        expect(callers).toEqual([relative(SOURCE, JOURNAL_LOGGER)])
    })

    it('CA-5 to CA-8 writes every line of a real hub with a timestamp, a readable level and an event or a msg, Fastify lines included', async () => {
        const { hub, port } = await startHubOnFreePort()
        await fetch('https://127.0.0.1:' + port + '/api/v1/health')
        const lines = hub.standardOutput().split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line) as Record<string, unknown>)

        expect(lines.some(line => line.msg !== undefined && line.event === undefined)).toBe(true)
        expect(lines.some(line => line.event === 'HTTP_REQUEST')).toBe(true)
        for (const line of lines) {
            expect(line.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
            expect(['INFO', 'WARN', 'ERROR']).toContain(line.level)
            expect(line.event !== undefined || line.msg !== undefined).toBe(true)
            expect(line).not.toHaveProperty('time')
        }
    }, TEST_TIMEOUT_MS)
})
