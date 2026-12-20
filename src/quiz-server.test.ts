import { afterEach, beforeEach, describe, expect, it, Mock, vi } from "vitest";
import { QuizServer } from "./quiz-server";
import { routesProtectedBy } from "./test-support/routes-protected-by";
import { serverConfiguration } from "./test-support/server-configuration";

describe("The assembled hub", () => {
    let server: QuizServer;
    beforeEach(() => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        server = new QuizServer({
            ...routesProtectedBy({ middleware: async () => { } }),
            server: serverConfiguration()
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

describe("The assembled hub and the buzzers looking for it (US-023)", () => {
    let discovery: { start: Mock<() => Promise<void>>, stop: Mock<() => Promise<void>> };
    let server: QuizServer;
    beforeEach(() => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        discovery = { start: vi.fn(() => Promise.resolve()), stop: vi.fn(() => Promise.resolve()) };
        server = new QuizServer({
            ...routesProtectedBy({ middleware: async () => { } }),
            server: serverConfiguration({ discovery })
        });
    });
    afterEach(async () => {
        await server.stop();
        vi.restoreAllMocks();
    });
    it("US-023/CA-1 starts answering the buzzers before it listens", async () => {
        const listen = vi.spyOn(server["app"], "listen");

        await server.start();

        expect(discovery.start).toHaveBeenCalledOnce();
        expect(discovery.start.mock.invocationCallOrder[0]).toBeLessThan(listen.mock.invocationCallOrder[0] ?? 0);
    });
    it("US-023/CA-5 fails to start with the cause of the discovery, without listening", async () => {
        const listen = vi.spyOn(server["app"], "listen");
        const cause = new Error("bind EADDRINUSE 0.0.0.0:47000");
        discovery.start.mockRejectedValue(cause);

        await expect(server.start()).rejects.toBe(cause);
        expect(listen).not.toHaveBeenCalled();
    });
    it("US-023 stops answering the buzzers when it stops", async () => {
        await server.start();

        await server.stop();

        expect(discovery.stop).toHaveBeenCalled();
    });
});
