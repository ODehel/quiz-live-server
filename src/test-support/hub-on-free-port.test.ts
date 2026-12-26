import Database from "better-sqlite3";
import { AddressInfo, createServer, Server } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuizServer } from "../quiz-server";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "../websocket/connection-registry";
import { buildHub } from "./assembled-hub";
import { freePort, startOnFreePort } from "./hub-on-free-port";

// The helper that starts a hub of the tests in the process of the tests is itself proved here: another server of the run may take
// the port that it probed before the hub listens there.
describe("startOnFreePort: each hub started in the process of the tests listens on a port of its own", () => {
    let database: Database.Database;
    let built: QuizServer[];
    let holders: Server[];

    beforeEach(() => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        database = new Database(":memory:");
        built = [];
        holders = [];
    });

    afterEach(async () => {
        await Promise.all(built.map(server => server.stop()));
        await Promise.all(holders.map(holder => new Promise(closed => holder.close(closed))));
        database.close();
        vi.restoreAllMocks();
    });

    // A port that another server of the run holds on every IPv4 interface, as the hub would: it took the port after the probe.
    async function takenPort(): Promise<number> {
        const holder = createServer();
        holders.push(holder);
        await new Promise<void>(listening => holder.listen(0, "0.0.0.0", listening));
        return (holder.address() as AddressInfo).port;
    }

    // A probe that finds the ports given, in turn, then free ports.
    function probeFinding(...ports: number[]): () => Promise<number> {
        return async () => ports.shift() ?? freePort();
    }

    // A hub of the tests, kept with the others that were built so that each one is stopped after the test.
    function hubOn(port: number): QuizServer {
        const clock = { now: () => new Date(Date.UTC(2026, 11, 11, 10, 0, 0)) };
        const server = buildHub({
            database, port, clock, registry: new ConnectionRegistry(clock), scheduler: { schedule: () => ({ cancel: () => { } }) }, uuids: { generate: vi.fn() },
            roles: { admin: UserRole.ADMIN }, participantResolver: { resolve: vi.fn() }, buzzerUsernames: { usernameOf: vi.fn() }
        });
        built.push(server);
        vi.spyOn(server, "stop");
        return server;
    }

    it("starts the hub that it builds on a free port, and gives that hub and its port", async () => {
        const { server, port } = await startOnFreePort(hubOn);

        expect(built).toEqual([server]);
        expect((await fetch(`https://127.0.0.1:${port}/api/v1/health`)).status).toBe(200);
    });

    it("builds the hub on the port that the given probe finds", async () => {
        const probed = await freePort();

        const { port } = await startOnFreePort(hubOn, probeFinding(probed));

        expect(port).toBe(probed);
        expect((await fetch(`https://127.0.0.1:${probed}/api/v1/health`)).status).toBe(200);
    });

    it("builds and starts a new hub on another free port when the port probed was taken before the hub could listen there", async () => {
        const taken = await takenPort();

        const { server, port } = await startOnFreePort(hubOn, probeFinding(taken));

        expect(port).not.toBe(taken);
        expect(built).toHaveLength(2);
        expect(built[1]).toBe(server);
        expect(built[0]?.stop).toHaveBeenCalledOnce();
        expect((await fetch(`https://127.0.0.1:${port}/api/v1/health`)).status).toBe(200);
    });

    it("does not build another hub when the start fails for another cause than a taken port, and gives that failure as it is", async () => {
        const failure = await startOnFreePort(hubOn, probeFinding(-1)).catch((error: unknown) => error);

        expect(failure).toMatchObject({ code: "ERR_SOCKET_BAD_PORT" });
        expect(built).toHaveLength(1);
        expect(built[0]?.stop).toHaveBeenCalledOnce();
    });

    it("gives up, naming its attempts and giving the last failure as the cause, once its port was taken on each of 3 attempts", async () => {
        const taken = await takenPort();

        const failure = await startOnFreePort(hubOn, probeFinding(taken, taken, taken)).catch((error: unknown) => error);

        expect(failure).toMatchObject({ message: "The hub of the test found its port taken on each of 3 attempts", cause: { code: "EADDRINUSE" } });
        expect(built).toHaveLength(3);
        built.forEach(server => expect(server.stop).toHaveBeenCalledOnce());
    });
});

// The probe of a free port is shared by every hub of the tests, in the process of the tests or in a child process: it never gives the default
// port of the hub, which a hub of the machine (the developer's own) may hold, and which some tests of index.test.ts must never open.
describe("freePort: the probe of a port for a hub of the tests never gives the default port of the hub", () => {
    // A probe of the system that finds the ports given, in turn.
    function systemFinding(...ports: number[]): () => Promise<number> {
        return async () => ports.shift() ?? Promise.reject(new Error("The probe was asked for more ports than the test gave"));
    }

    it("probes again when the system gives the default port 3000, and gives the next port", async () => {
        expect(await freePort(systemFinding(3000, 3001))).toBe(3001);
    });

    it.each([2999, 3001])("gives the port %i that the system finds, next to the default port", async (port) => {
        expect(await freePort(systemFinding(port))).toBe(port);
    });
});

// The hub listens on every IPv4 interface (src/quiz-server.ts): a port that the probe finds free on another host only may be taken there.
describe("freePort: the probe asks the system for a free port on every IPv4 interface, where the hub listens", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    // The port and host that a call of listen asks for, whether given in turn (port, host, callback) or as options ({ port, host }, callback).
    function requestedAddress([first, second]: unknown[]): unknown {
        return typeof first === "object" ? first : { port: first, host: second };
    }

    it("asks to listen on a port chosen by the system, on host 0.0.0.0", async () => {
        const listen = vi.spyOn(Server.prototype, "listen");

        await freePort();

        expect(listen.mock.calls.map(requestedAddress)).toContainEqual(expect.objectContaining({ port: 0, host: "0.0.0.0" }));
    });
});
