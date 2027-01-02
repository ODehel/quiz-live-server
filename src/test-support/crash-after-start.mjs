// Test-only module, preloaded into the real hub (`NODE_OPTIONS=--import=<this file>`) by the tests of the journal (src/hub-journal-file.test.ts).
// With CRASH_AFTER_START=<message>, an error that nothing catches is thrown as soon as the journal file of the hub says HUB_STARTED, as a bug of the hub would throw it.
// It is inert without that variable, and it is never loaded by production code.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

function hubHasStarted() {
    try {
        const directory = join(process.cwd(), 'logs')
        return readdirSync(directory).some(name => readFileSync(join(directory, name), 'utf8').includes('"event":"HUB_STARTED"'))
    } catch {
        return false
    }
}

if (process.env.CRASH_AFTER_START !== undefined) {
    const message = process.env.CRASH_AFTER_START
    const watch = setInterval(() => {
        if (!hubHasStarted()) return
        clearInterval(watch)
        throw new Error(message)
    }, 20)
}
