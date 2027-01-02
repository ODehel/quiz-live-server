import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { filesOfWorkDirectory, refusedHub, startHubOnFreePort, TEST_TIMEOUT_MS, useHubWorkDirectory, workDirectory } from './test-support/hub-process'

// US-025 on the real process: `npm start` reads APPLICATION_DIRECTORY. What is served, and at which URL, is proved by src/routes/application-routes-server.test.ts.
useHubWorkDirectory()

describe('the application served by the hub', () => {
    let build: string
    beforeEach(() => {
        build = join(workDirectory, 'build')
        mkdirSync(build)
    })

    it('US-025/CA-2 and CA-4 serves the build of the directory named by APPLICATION_DIRECTORY', async () => {
        writeFileSync(join(build, 'index.html'), 'the page')
        writeFileSync(join(build, 'main-ABC.js'), 'the code')
        const { port } = await startHubOnFreePort({ APPLICATION_DIRECTORY: build })
        const textAt = async (path: string) => (await fetch('https://127.0.0.1:' + port + path)).text()

        expect([await textAt('/pilot/play'), await textAt('/main-ABC.js')]).toEqual(['the page', 'the code'])
    }, TEST_TIMEOUT_MS)

    it('US-025/CA-7 refuses to start on a directory without a build, and leaves no file', async () => {
        const hub = await refusedHub({ APPLICATION_DIRECTORY: build })

        expect(hub.errors()).toContain('Server starting failed: APPLICATION_DIRECTORY must be')
        expect(filesOfWorkDirectory()).toEqual(['build'])
    }, TEST_TIMEOUT_MS)

    it('US-025/CA-7 reports only the DISCOVERY_PORT error when both are refused', async () => {
        const hub = await refusedHub({ APPLICATION_DIRECTORY: build, DISCOVERY_PORT: 'abc' })

        expect(hub.errors()).toContain('DISCOVERY_PORT')
        expect(hub.errors()).not.toContain('APPLICATION_DIRECTORY')
    }, TEST_TIMEOUT_MS)
})
