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

// Builds a hub of the tests on a port that is free when probed and starts it. Another server of the run may take the port
// before the hub listens there: the hub that failed is stopped, and a new one is built and started on another free port,
// PORT_ATTEMPTS times at most. Any other failure is the test's own and is thrown as it is. nextPort exists only to make the
// race deterministic in the tests of the helper.
export async function startOnFreePort(build: (port: number) => QuizServer, nextPort: () => Promise<number> = freePort): Promise<{ server: QuizServer, port: number }> {
    for (let attempt = 1; ; attempt++) {
        const port = await nextPort();
        const server = build(port);
        try {
            await server.start();
            return { server, port };
        } catch (error) {
            await server.stop();
            if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
            if (attempt === PORT_ATTEMPTS) throw new Error(`The hub of the test found its port taken on each of ${PORT_ATTEMPTS} attempts`, { cause: error });
        }
    }
}
