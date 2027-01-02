import { inject } from "vitest";
import rateLimitMiddleware from "../infrastructure/rate-limit-middleware";
import { Uuidv7Generator } from "../infrastructure/uuidv7-generator";
import { createJournalLogger } from "../common/journal-logger";
import { QuizServerConfiguration } from "../quiz-server-configuration.interface";

// The configuration of QuizServer itself for a test: no network interface, no uptime, a port chosen by the system, the certificate that the clients of the tests trust, no rate limit and no answer to the buzzers looking for the hub,
// unless the test names what it changes.
export function serverConfiguration(overrides: Partial<QuizServerConfiguration> = {}): QuizServerConfiguration {
    const clock = { now: () => new Date() };
    return {
        clock, network: { networkInterfaces: () => ({}) }, uptime: { seconds: () => 0 }, version: "test", port: 0, certificate: inject("hubCertificate"),
        rateLimitMiddleware: async () => { },
        discovery: { start: async () => { }, stop: async () => { } },
        requestIds: new Uuidv7Generator(),
        logger: createJournalLogger(clock),
        ...overrides
    };
}

// The real rate limit of the hub, with the number of requests a minute given.
export function rateLimitedTo(maxRequestsPerMinute: number): QuizServerConfiguration["rateLimitMiddleware"] {
    return async (app) => { await rateLimitMiddleware(app, { maxRequestsPerMinute }); };
}
