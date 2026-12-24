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

// US-022 CA-23, CA-24 and CA-10 on the assembled hub: the real routes and WebSockets, the real reporter writing JSON lines to a stream that the test reads.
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
        journal = [];
        const stream = { write: (line: string) => { journal.push(JSON.parse(line) as Record<string, unknown>); } };
        const real = new SystemScheduler();
        const quickHeartbeat: Scheduler = { schedule: (callback, delayMs) => real.schedule(callback, delayMs === HEARTBEAT_INTERVAL_MS ? 1 : delayMs) };
        const roles = { [ADMIN_TOKEN]: UserRole.ADMIN, buzzer: UserRole.PLAYER };
        ({ server, port } = await startOnFreePort(free => buildHub({
            database, port: free, registry: new ConnectionRegistry({ now: () => new Date() }), scheduler: quickHeartbeat, clock: { now: () => new Date() },
            uuids: new Uuidv7Generator(), messageIds: new Uuidv7Generator(), wsEventReporter: new PinoWsEventReporter(pino({}, stream)),
            roles, buzzerUsernames: { usernameOf: sub => Promise.resolve(sub) },
            participantResolver: { resolve: (sub: string) => Promise.resolve({ id: sub, username: sub, role: roles[sub as keyof typeof roles] ?? UserRole.PLAYER }) }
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
});
