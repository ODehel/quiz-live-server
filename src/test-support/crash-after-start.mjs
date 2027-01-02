// Test-only module, preloaded into the real hub (`NODE_OPTIONS=--import=<this file>`) by the tests of the journal (src/hub-journal-file.test.ts).
// With CRASH_AFTER_START=<message>, an error that nothing catches is thrown a moment after the start, as a bug of the hub would throw it.
// It is inert without that variable, and it is never loaded by production code.
if (process.env.CRASH_AFTER_START !== undefined) {
    const message = process.env.CRASH_AFTER_START
    setTimeout(() => { throw new Error(message) }, 1500)
}
