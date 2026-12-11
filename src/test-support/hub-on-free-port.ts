import { createServer } from "node:net";
import { readPort } from "../common/read-port";
import { QuizServer } from "../quiz-server";

const PORT_ATTEMPTS = 3;

// The default port of the hub, read from its own rule rather than written again here.
const DEFAULT_PORT = readPort({});

// A port that the system finds free on every IPv4 interface, where the hub listens: the probe closes it at once, so another server of the run may take it before the hub listens there.
function portFreeOnTheSystem(): Promise<number> {
    return new Promise((resolve, reject) => {
        const probe = createServer();
        probe.once("error", reject);
        probe.listen(0, "0.0.0.0", () => {
            const { port: free } = probe.address() as { port: number };
            probe.close(() => resolve(free));
        });
    });
}

// A port that is free when probed, never the default port of the hub, which a hub of the machine may hold. probe exists only to make
// the port that the system finds deterministic in the tests of the helper.
export async function freePort(probe: () => Promise<number> = portFreeOnTheSystem): Promise<number> {
    for (;;) {
        const port = await probe();
        if (port !== DEFAULT_PORT) return port;
    }
}

// One attempt to start a hub of the tests on a given port: the hub, and its start, which settles once the hub listens there or failed to.
interface Attempt<Hub> {
    hub: Hub;
    started: Promise<unknown>;
}

// The rule shared by every hub of the tests, whatever its kind: the hub is started on a port that is free when probed. Another server of
// the run may take the port before the hub listens there: the start is then attempted again on another free port, PORT_ATTEMPTS times
// at most, and the last failure is the cause of giving up. Any other failure is the test's own and is thrown as it is, without another
// attempt. Each kind of hub gives its attempt and tells, from the hub and the failure of its start, whether its port was taken.
// nextPort exists only to make the race deterministic in the tests of the helpers.
export async function startOnFreePortWith<Hub>(attemptOn: (port: number) => Attempt<Hub>, portTaken: (hub: Hub, failure: unknown) => boolean,
    nextPort: () => Promise<number> = freePort): Promise<{ hub: Hub, port: number }> {
    for (let attempt = 1; ; attempt++) {
        const port = await nextPort();
        const { hub, started } = attemptOn(port);
        try {
            await started;
            return { hub, port };
        } catch (failure) {
            if (!portTaken(hub, failure)) throw failure;
            if (attempt === PORT_ATTEMPTS) throw new Error(`The hub of the test found its port taken on each of ${PORT_ATTEMPTS} attempts`, { cause: failure });
        }
    }
}

// Builds a hub of the tests in the process of the tests and starts it, by the rule of startOnFreePortWith. A hub whose start failed is
// stopped, whatever the failure, and the next attempt builds a new one: a Fastify instance that failed to listen is not used again.
export async function startOnFreePort(build: (port: number) => QuizServer, nextPort: () => Promise<number> = freePort): Promise<{ server: QuizServer, port: number }> {
    const { hub: server, port } = await startOnFreePortWith(port => {
        const server = build(port);
        return { hub: server, started: stoppedOnFailure(server) };
    }, (_server, failure) => (failure as NodeJS.ErrnoException).code === "EADDRINUSE", nextPort);
    return { server, port };
}

async function stoppedOnFailure(server: QuizServer): Promise<void> {
    try {
        await server.start();
    } catch (failure) {
        await server.stop();
        throw failure;
    }
}
