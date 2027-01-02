import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import pino from "pino";
import { Scheduler } from "../common/scheduler.interface";
import { SystemScheduler } from "../infrastructure/system-scheduler";
import { Uuidv7Generator } from "../infrastructure/uuidv7-generator";
import { QuizServer } from "../quiz-server";
import { SqliteQuestionRepository } from "../questions/sqlite-question-repository";
import { SqliteQuizRepository } from "../quizzes/sqlite-quiz-repository";
import { buildHub, connectClient, HubClient, stopHub } from "../test-support/assembled-hub";
import { startOnFreePort } from "../test-support/hub-on-free-port";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "./connection-registry";
import { PinoWsEventReporter } from "./pino-ws-event-reporter";

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HEARTBEAT_INTERVAL_MS = 30_000;
const ADMIN_TOKEN = "an-admin-token-that-must-never-be-journaled";
const REFUSED_TOKEN = "a-refused-token-that-must-never-be-journaled";
const EXPIRED_TOKEN = "an-expired-token-that-must-never-be-journaled";

// US-022 CA-23, CA-24, CA-10 and CA-36 to CA-39 on the assembled hub: the real routes and WebSockets, the real reporter writing JSON lines to a stream that the test reads.
// The real scheduler runs the timers, but the heartbeat is made to tick at once: a line of a timer is one that no message is treating.
describe("The journal of the WebSocket messages on the assembled hub (US-022 CA-23, CA-24, CA-10)", () => {
    let database: Database.Database;
    let server: QuizServer;
    let clients: HubClient[];
    let port: number;
    let journal: Record<string, unknown>[];

    beforeEach(async () => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        database = new Database(":memory:");
        new SqliteQuizRepository(database);
        new SqliteQuestionRepository(database);
        clients = [];
        // The lines go to the array of this test: a connection of the test before, closed after it, writes to its own.
        const lines: Record<string, unknown>[] = [];
        journal = lines;
        const stream = { write: (line: string) => { lines.push(JSON.parse(line) as Record<string, unknown>); } };
        const real = new SystemScheduler();
        const quickHeartbeat: Scheduler = { schedule: (callback, delayMs) => real.schedule(callback, delayMs === HEARTBEAT_INTERVAL_MS ? 1 : delayMs) };
        const roles = { [ADMIN_TOKEN]: UserRole.ADMIN, buzzer: UserRole.PLAYER };
        ({ server, port } = await startOnFreePort(free => buildHub({
            database, port: free, registry: new ConnectionRegistry({ now: () => new Date() }), scheduler: quickHeartbeat, clock: { now: () => new Date() },
            uuids: new Uuidv7Generator(), messageIds: new Uuidv7Generator(), wsEventReporter: new PinoWsEventReporter(pino({}, stream)),
            roles, buzzerUsernames: { usernameOf: sub => Promise.resolve(sub) },
            participantResolver: { resolve: (sub: string) => Promise.resolve({ id: sub, username: sub === ADMIN_TOKEN ? "admin" : sub, role: roles[sub as keyof typeof roles] ?? UserRole.PLAYER }) },
            inspectToken: token => ({ valid: token !== REFUSED_TOKEN, reason: token === EXPIRED_TOKEN ? "expired" : "valid" })
        })));
    });

    afterEach(async () => {
        await stopHub(clients, server, database);
        vi.restoreAllMocks();
    });

    const events = (event: string) => journal.filter(line => line.event === event);

    // The messages are sent, then a request of the game state, which is answered once the messages before it are treated.
    async function sendThenSync(client: HubClient, ...messages: object[]): Promise<void> {
        const answered = new Promise<void>(resolve => client.socket.once("message", () => resolve()));
        messages.forEach(message => client.socket.send(JSON.stringify(message)));
        client.socket.send(JSON.stringify({ type: "request_game_state" }));
        await answered;
    }

    it("CA-23 gives the authentication message a UUIDv7 correlation id, which its line of the journal carries", async () => {
        await connectClient(port, clients, ADMIN_TOKEN);
        expect(events("WEBSOCKET_AUTHENTICATED")).toEqual([expect.objectContaining({ correlation_id: expect.stringMatching(UUID_V7) as unknown })]);
    });

    it("CA-23 gives each message its own correlation id, which every line that its treatment writes shares (CA-24)", async () => {
        const client = await connectClient(port, clients, "buzzer");
        await sendThenSync(client, { type: "no_such_message" }, { type: "trigger_title" });
        const ignored = events("WEBSOCKET_MESSAGE_IGNORED").map(line => line.correlation_id);
        expect(ignored).toHaveLength(2);
        expect(new Set([...ignored, events("WEBSOCKET_AUTHENTICATED")[0]?.correlation_id]).size).toBe(3);
        ignored.forEach(id => expect(id).toMatch(UUID_V7));
    });

    it("CA-10 writes no correlation id on the line of a connection, nor on the one of a timer", async () => {
        const silent = await connectClient(port, clients, "buzzer", { autoPong: false });
        await new Promise<void>(resolve => silent.socket.once("close", () => resolve()));
        const withoutId = [...events("WEBSOCKET_CONNECTED"), ...events("WEBSOCKET_HEARTBEAT_TIMEOUT"), ...events("WEBSOCKET_DISCONNECTED")];
        expect(new Set(withoutId.map(line => line.event))).toEqual(new Set(["WEBSOCKET_CONNECTED", "WEBSOCKET_HEARTBEAT_TIMEOUT", "WEBSOCKET_DISCONNECTED"]));
        withoutId.forEach(line => expect(line).not.toHaveProperty("correlation_id"));
    });

    it("CA-32 writes the token of the authentication message on no line", async () => {
        await connectClient(port, clients, ADMIN_TOKEN);
        expect(JSON.stringify(journal)).not.toContain(ADMIN_TOKEN);
    });
    const journalOfConnections = () => journal.filter(line => typeof line.event === "string" && /^WEBSOCKET_(AUTHENTICATED|DISCONNECTED|SESSION_REPLACED|TOKEN_REFRESH_FAILED)$/.test(line.event));

    it("CA-36 says who arrives: username, role and IP, beside the summary of the connections", async () => {
        await connectClient(port, clients, "buzzer");
        await connectClient(port, clients, ADMIN_TOKEN);
        const ip = events("WEBSOCKET_CONNECTED")[0]?.ip;
        expect(ip).toEqual(expect.any(String));
        expect(events("WEBSOCKET_AUTHENTICATED")).toEqual([
            expect.objectContaining({ level: 30, username: "buzzer", role: "buzzer", ip, buzzers_connected: 1, admin_connected: 0 }),
            expect.objectContaining({ level: 30, username: "admin", role: "admin", ip, buzzers_connected: 1, admin_connected: 1 })
        ]);
    });

    it.each([
        ["a goodbye", 1000, (client: HubClient) => client.socket.close(1000)],
        ["no goodbye", 1006, (client: HubClient) => client.socket.terminate()]
    ])("CA-37 says who leaves and how: the close code of a connection that ended with %s is %s", async (_ending, closeCode, end) => {
        const client = await connectClient(port, clients, "buzzer");
        end(client);
        await vi.waitFor(() => expect(events("WEBSOCKET_DISCONNECTED")).toEqual([
            expect.objectContaining({ level: 30, username: "buzzer", role: "buzzer", ip: expect.any(String) as unknown, close_code: closeCode, buzzers_connected: 0 })
        ]));
    });

    it.each([
        ["a buzzer", "buzzer", "buzzer", "buzzer"],
        ["the admin", ADMIN_TOKEN, "admin", "admin"]
    ])("CA-38 journals %s replaced by a newer connection, with its username and role, and no disconnection for it", async (_who, token, username, role) => {
        const replaced = await connectClient(port, clients, token);
        const closed = new Promise<void>(resolve => replaced.socket.once("close", () => resolve()));
        const newer = await connectClient(port, clients, token);
        await closed;
        // The newer connection leaves after the replaced one: its line is the only disconnection once it is written, so that the absence of the other one is not a line still to come.
        newer.socket.close(1000);
        await vi.waitFor(() => expect(events("WEBSOCKET_DISCONNECTED")).toHaveLength(1));
        const arrivals = events("WEBSOCKET_CONNECTED");
        expect(events("WEBSOCKET_SESSION_REPLACED")).toEqual([expect.objectContaining({ level: 30, username, role, ip: arrivals[1]?.ip })]);
        expect(events("WEBSOCKET_SESSION_REPLACED")[0]).not.toHaveProperty("close_code");
        expect(events("WEBSOCKET_DISCONNECTED")).toEqual([expect.objectContaining({ username, role, close_code: 1000, buzzers_connected: 0 })]);
    });

    it.each([
        ["TOKEN_MISMATCH", ADMIN_TOKEN],
        ["TOKEN_INVALID", REFUSED_TOKEN],
        ["TOKEN_EXPIRED", EXPIRED_TOKEN]
    ])("CA-39 journals an auth_refresh refused as %s, as a warning, with who asked and never the token", async (reason, token) => {
        const client = await connectClient(port, clients, "buzzer");
        const closed = new Promise<void>(resolve => client.socket.once("close", () => resolve()));
        client.socket.send(JSON.stringify({ type: "auth_refresh", token }));
        await closed;
        expect(events("WEBSOCKET_TOKEN_REFRESH_FAILED")).toEqual([expect.objectContaining({ level: 40, username: "buzzer", role: "buzzer", reason })]);
        expect(JSON.stringify(journal)).not.toContain(token);
    });

    it("CA-36 to CA-39 write no password and no token on the lines of the connections", async () => {
        await connectClient(port, clients, ADMIN_TOKEN);
        expect(JSON.stringify(journalOfConnections())).not.toContain(ADMIN_TOKEN);
    });
});
