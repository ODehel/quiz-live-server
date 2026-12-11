import { QuizServer } from "../quiz-server";
import { freePort } from "./assembled-hub";

// Builds a hub of the tests on a port that is free when probed and starts it. Another server of the run may take the port
// before the hub listens there: the hub that failed is stopped, and a new one is built and started on another free port.
// Any other failure is the test's own and is thrown as it is. nextPort exists only to make the race deterministic in the
// tests of the helper.
export async function startOnFreePort(build: (port: number) => QuizServer, nextPort: () => Promise<number> = freePort): Promise<{ server: QuizServer, port: number }> {
    for (;;) {
        const port = await nextPort();
        const server = build(port);
        try {
            await server.start();
            return { server, port };
        } catch (error) {
            await server.stop();
            if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
        }
    }
}
