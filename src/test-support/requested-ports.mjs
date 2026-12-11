// Test-only module, preloaded into the real hub (`NODE_OPTIONS=--import=<this file>`) by src/index.test.ts, alone or after loopback-only-network.mjs.
// It lets a test observe the hub itself rather than the state of a port: every port that a listen asks for is appended, one per line,
// to the file named by REQUESTED_PORTS_FILE, and nothing is written on the console that the tests read. A hub refused at startup
// leaves that file absent, whatever another server of the run holds on its port.
// It changes no behaviour of the hub but one: a listen asked on the default port 3000 (US-001 CA-5) binds a port that the system picks
// instead, so that the tests of the default port never open nor need the real port 3000 of the machine.
// A listen without a port in an options object (a pipe, such as the one of the tsx launcher) is neither recorded nor changed.
// It is inert without REQUESTED_PORTS_FILE, and it is never loaded by production code.
import { appendFileSync } from 'node:fs'
import { Server } from 'node:net'

const requestedPortsFile = process.env.REQUESTED_PORTS_FILE
const DEFAULT_PORT = 3000
const PORT_PICKED_BY_THE_SYSTEM = 0

if (requestedPortsFile !== undefined) {
    const listen = Server.prototype.listen
    // Fastify listens with an options object (`server.listen({ port, host })`): only that form is looked at.
    Server.prototype.listen = function (options, ...rest) {
        if (typeof options !== 'object' || options === null || !('port' in options)) return listen.call(this, options, ...rest)
        appendFileSync(requestedPortsFile, options.port + '\n')
        const port = Number(options.port) === DEFAULT_PORT ? PORT_PICKED_BY_THE_SYSTEM : options.port
        return listen.call(this, { ...options, port }, ...rest)
    }
}
