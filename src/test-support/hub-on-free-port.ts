import { QuizServer } from "../quiz-server";
import { freePort } from "./assembled-hub";

// Builds a hub of the tests on a port that is free when probed and starts it.
export async function startOnFreePort(build: (port: number) => QuizServer): Promise<{ server: QuizServer, port: number }> {
    const port = await freePort();
    const server = build(port);
    await server.start();
    return { server, port };
}
