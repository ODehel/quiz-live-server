import { AddressInfo, connect as connectInClear } from "node:net";
import tls, { connect, ConnectionOptions, TLSSocket } from "node:tls";
import { afterEach, beforeEach, describe, expect, inject, it, Mock, vi } from "vitest";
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

describe("The assembled hub in TLS (US-024)", () => {
    let server: QuizServer;
    let port: number;
    // Node refuses TLS 1.0 and 1.1 of itself today: its defaults are lowered, so that the refusal observed is the one that the hub asks for.
    const { DEFAULT_MIN_VERSION, DEFAULT_CIPHERS } = tls;
    beforeEach(async () => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        tls.DEFAULT_MIN_VERSION = "TLSv1";
        tls.DEFAULT_CIPHERS = "DEFAULT@SECLEVEL=0";
        server = new QuizServer({
            ...routesProtectedBy({ middleware: async () => { } }),
            server: serverConfiguration()
        });
        await server.start();
        port = (server["app"].server.address() as AddressInfo).port;
    });
    afterEach(async () => {
        tls.DEFAULT_MIN_VERSION = DEFAULT_MIN_VERSION;
        tls.DEFAULT_CIPHERS = DEFAULT_CIPHERS;
        await server.stop();
        vi.restoreAllMocks();
    });

    // Resolves once the handshake is done, rejects with its failure.
    function handshake(options: ConnectionOptions): Promise<TLSSocket> {
        return new Promise((resolve, reject) => {
            const socket: TLSSocket = connect({ host: "127.0.0.1", port, ...options }, () => {
                socket.destroy();
                resolve(socket);
            });
            socket.once("error", reject);
        });
    }

    it("US-024/CA-6 answers in HTTPS", async () => {
        const response = await fetch(`https://127.0.0.1:${port}/api/v1/health`);

        expect(response.status).toBe(200);
    });

    it("US-024/CA-9 presents the certificate whose fingerprint a client computes as the hub does", async () => {
        const fingerprint = await new Promise<string>((resolve, reject) => {
            const socket = connect({ host: "127.0.0.1", port }, () => {
                resolve(socket.getPeerCertificate().fingerprint256);
                socket.destroy();
            });
            socket.once("error", reject);
        });

        expect(fingerprint.replaceAll(":", "").toLowerCase()).toBe(inject("hubCertificate").fingerprint);
    });

    it("US-024/CA-6 closes the connection of a client that speaks HTTP in clear, without any HTTP answer", async () => {
        const received = await new Promise<string>((resolve) => {
            let answer = "";
            const socket = connectInClear({ host: "127.0.0.1", port }, () => socket.write("GET /api/v1/health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n"));
            socket.on("data", chunk => { answer += chunk.toString("latin1"); });
            // A connection reset is a close too: "close" follows it.
            socket.on("error", () => { });
            socket.on("close", () => resolve(answer));
        });

        expect(received).not.toContain("HTTP/");
    });

    // The security level 0 lets the client itself offer TLS 1.0 and 1.1: the refusal observed is the alert of the hub.
    it.each(["TLSv1", "TLSv1.1"] as const)("US-024/CA-7 refuses %s at the handshake", async (version) => {
        const refused = handshake({ minVersion: version, maxVersion: version, ciphers: "DEFAULT@SECLEVEL=0" });

        await expect(refused).rejects.toMatchObject({ code: "ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION" });
    });

    it.each(["TLSv1.2", "TLSv1.3"] as const)("US-024/CA-7 accepts %s", async (version) => {
        await expect(handshake({ minVersion: version, maxVersion: version })).resolves.toBeDefined();
    });
});
