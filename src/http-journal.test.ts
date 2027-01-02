import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuizServer } from "./quiz-server";
import { routesProtectedBy } from "./test-support/routes-protected-by";
import { createJournalLogger } from "./common/journal-logger";
import { serverConfiguration } from "./test-support/server-configuration";

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("The journal of the HTTP requests (US-022, CA-16 to CA-21)", () => {
    let server: QuizServer;
    let journal: Record<string, unknown>[];
    let nextIdentifiers: string[];
    beforeEach(async () => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        journal = [];
        nextIdentifiers = [];
        const journalStream = { write: (line: string) => { journal.push(JSON.parse(line) as Record<string, unknown>); } };
        server = new QuizServer({
            ...routesProtectedBy({ middleware: async () => { } }),
            server: serverConfiguration({ logger: createJournalLogger({ now: () => new Date() }, journalStream), requestIds: { generate: () => nextIdentifiers.shift() ?? "unexpected" } })
        });
        await server.start();
    });
    afterEach(async () => {
        await server.stop();
        vi.restoreAllMocks();
    });
    const events = (event: string) => journal.filter(line => line.event === event);

    it("CA-16 and CA-18 answers a request with the correlation id generated for it, in the header X-Correlation-Id", async () => {
        nextIdentifiers = ["id-of-the-request"];
        const response = await server.inject("/api/v1/health");
        expect(response.headers["x-correlation-id"]).toBe("id-of-the-request");
    });
    it("CA-16 generates a UUIDv7 with the real generator of the hub", async () => {
        await server.stop();
        server = new QuizServer({ ...routesProtectedBy({ middleware: async () => { } }), server: serverConfiguration() });
        await server.start();
        const response = await server.inject("/api/v1/health");
        expect(response.headers["x-correlation-id"]).toMatch(UUID_V7);
    });
    it("CA-16 gives each request its own id, and ignores the one a client sends", async () => {
        nextIdentifiers = ["first", "second"];
        const first = await server.inject({ url: "/api/v1/health", headers: { "x-correlation-id": "sent-by-the-client" } });
        const second = await server.inject("/api/v1/health");
        expect([first.headers["x-correlation-id"], second.headers["x-correlation-id"]]).toEqual(["first", "second"]);
    });
    it("CA-18 puts the header on a 404 too", async () => {
        nextIdentifiers = ["lost"];
        const response = await server.inject("/api/v1/unknown");
        expect([response.statusCode, response.headers["x-correlation-id"]]).toEqual([404, "lost"]);
    });
    it("CA-20 logs HTTP_REQUEST at INFO with the method, the URL, the source IP and the correlation id", async () => {
        nextIdentifiers = ["logged"];
        await server.inject({ method: "GET", url: "/api/v1/health?x=1", remoteAddress: "192.168.1.100" });
        expect(events("HTTP_REQUEST")).toEqual([expect.objectContaining({ level: "INFO", event: "HTTP_REQUEST", method: "GET", url: "/api/v1/health?x=1", ip: "192.168.1.100", correlation_id: "logged" })]);
    });
    it("CA-21 logs HTTP_RESPONSE at INFO with the status, the duration in ms and the correlation id", async () => {
        nextIdentifiers = ["answered"];
        await server.inject("/api/v1/unknown");
        expect(events("HTTP_RESPONSE")).toEqual([expect.objectContaining({ level: "INFO", event: "HTTP_RESPONSE", status: 404, correlation_id: "answered", duration_ms: expect.any(Number) as unknown })]);
    });
    it("CA-21 logs the response after the request", async () => {
        await server.inject("/api/v1/health");
        expect(journal.map(line => line.event).filter(Boolean)).toEqual(["HTTP_REQUEST", "HTTP_RESPONSE"]);
    });
    it("replaces the native lines of Fastify: no reqId, no line without event for a request", async () => {
        journal.length = 0;
        await server.inject("/api/v1/health");
        expect(journal.filter(line => line.event === undefined)).toEqual([]);
        expect(journal.filter(line => "reqId" in line)).toEqual([]);
    });
    it("CA-19 puts the correlation id of the request in the body of a 500, the one of the header and of the journal", async () => {
        await server.stop();
        const failing = serverConfiguration({ logger: createJournalLogger({ now: () => new Date() }, { write: (line: string) => { journal.push(JSON.parse(line) as Record<string, unknown>); } }), requestIds: { generate: () => "failed-request" }, uptime: { seconds: () => { throw new Error("no clock"); } } });
        server = new QuizServer({ ...routesProtectedBy({ middleware: async () => { } }), server: failing });
        await server.start();
        const response = await server.inject("/api/v1/health");
        expect([response.statusCode, response.json(), response.headers["x-correlation-id"]]).toEqual([500, { status: 500, error: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred. Please try again later.", correlation_id: "failed-request" }, "failed-request"]);
        expect(journal.filter(line => line.level === "ERROR")).toEqual([expect.objectContaining({ correlation_id: "failed-request" })]);
    });
    it("CA-10 carries the correlation id on every line written for the request", async () => {
        nextIdentifiers = ["same-request"];
        journal.length = 0;
        await server.inject("/api/v1/health");
        expect(journal).not.toHaveLength(0);
        expect(journal.map(line => line.correlation_id)).toEqual(journal.map(() => "same-request"));
    });
});
