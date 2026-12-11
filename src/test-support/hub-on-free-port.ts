import { QuizServer } from "../quiz-server";
import { freePort } from "./assembled-hub";

// Builds a hub of the tests on a port that is free when probed and starts it. nextPort exists only to make the race
// deterministic in the tests of the helper.
export async function startOnFreePort(build: (port: number) => QuizServer, nextPort: () => Promise<number> = freePort): Promise<{ server: QuizServer, port: number }> {
    const port = await nextPort();
    const server = build(port);
    await server.start();
    return { server, port };
}
