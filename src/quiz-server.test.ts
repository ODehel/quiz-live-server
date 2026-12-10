import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuizServer } from "./quiz-server";
import { routesProtectedBy } from "./test-support/routes-protected-by";

describe("The assembled hub", () => {
    let server: QuizServer;
    beforeEach(() => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        server = new QuizServer({
            ...routesProtectedBy({ middleware: async () => { } }),
            server: { clock: { now: () => new Date() }, network: { networkInterfaces: () => ({}) }, uptime: { seconds: () => 0 }, version: 'test', port: 0, rateLimitMiddleware: async () => { } }
        });
    });
    afterEach(async () => {
        await server.stop();
        vi.restoreAllMocks();
    });
    it("US-001/CA-1 (decision #51) asks for the address 0.0.0.0, not the loopback alone", async () => {
        const listen = vi.spyOn(server["app"], "listen");
        await server.start();
        expect(listen).toHaveBeenCalledWith(expect.objectContaining({ port: 0, host: "0.0.0.0" }));
    });
    it("US-003/CA-14 and CA-15 keeps its logger on, the authentication logs go through it", () => {
        expect(server["app"].log.level).toBe("info");
    });
});
