import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
    let calls: string[];
    let discoveryStart: () => Promise<void>;
    let server: QuizServer;
    beforeEach(() => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        calls = [];
        discoveryStart = async () => { calls.push("discovery start"); };
        server = new QuizServer({
            ...routesProtectedBy({ middleware: async () => { } }),
            server: serverConfiguration({ discovery: { start: () => discoveryStart(), stop: async () => { calls.push("discovery stop"); } } })
        });
        vi.spyOn(server["app"], "listen").mockImplementation((async () => { calls.push("listen"); }) as never);
    });
    afterEach(async () => {
        await server.stop();
        vi.restoreAllMocks();
    });
    it("US-023/CA-1 starts answering the buzzers before it listens", async () => {
        await server.start();

        expect(calls).toEqual(["discovery start", "listen"]);
    });
    it("US-023/CA-5 fails to start with the cause of the discovery, without listening", async () => {
        const cause = new Error("bind EADDRINUSE 0.0.0.0:47000");
        discoveryStart = async () => { throw cause; };

        await expect(server.start()).rejects.toBe(cause);
        expect(calls).not.toContain("listen");
    });
    it("US-023 stops answering the buzzers when it stops", async () => {
        await server.start();

        await server.stop();

        expect(calls).toContain("discovery stop");
    });
});
