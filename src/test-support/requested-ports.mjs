// Test-only module, preloaded into the real hub (`NODE_OPTIONS=--import=<this file>`) by src/index.test.ts, alone or after loopback-only-network.mjs.
// It lets a test observe the hub itself rather than the state of a port: every port that a listen asks for is appended, one per line,
// to the file named by REQUESTED_PORTS_FILE, and nothing is written on the console that the tests read. A hub refused at startup
// leaves that file absent, whatever another server of the run holds on its port.
// It changes no behaviour of the hub but one: a listen asked on the port named by REDIRECTED_PORT binds a port that the system picks
// instead. The test gives there the default port of the hub, read from the production rule (`readPort({})`, US-001 CA-5), so that the tests
// of the default port never open nor need that real port of the machine, and this module knows no port of its own.
// A listen without a port in an options object (a pipe, such as the one of the tsx launcher) is neither recorded nor changed.
// It is inert without REQUESTED_PORTS_FILE; with it, a REDIRECTED_PORT that is absent or not made of ASCII digits only stops the process
// at load, so that the port to redirect is never guessed. No range is checked here: the only value given comes from `readPort({})`,
// already bounded by the production rule, and a port out of range would never be asked for. It is never loaded by production code.
import { appendFileSync } from 'node:fs'
import { Server } from 'node:net'

const requestedPortsFile = process.env.REQUESTED_PORTS_FILE
const PORT_PICKED_BY_THE_SYSTEM = 0

function redirectedPort() {
    const value = process.env.REDIRECTED_PORT
    if (!/^[0-9]+$/.test(value ?? ''))
        throw new Error('requested-ports.mjs: REDIRECTED_PORT must name the port to redirect, in ASCII digits only, when REQUESTED_PORTS_FILE is set.')
    return Number(value)
}

if (requestedPortsFile !== undefined) {
    const portToRedirect = redirectedPort()
    const listen = Server.prototype.listen
    // Fastify listens with an options object (`server.listen({ port, host })`): only that form is looked at.
    Server.prototype.listen = function (options, ...rest) {
        if (typeof options !== 'object' || options === null || !('port' in options)) return listen.call(this, options, ...rest)
        appendFileSync(requestedPortsFile, options.port + '\n')
        const port = Number(options.port) === portToRedirect ? PORT_PICKED_BY_THE_SYSTEM : options.port
        return listen.call(this, { ...options, port }, ...rest)
    }
}
