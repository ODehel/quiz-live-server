import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { SqliteQuizRepository } from "../quizzes/sqlite-quiz-repository";
import { SqliteQuestionRepository } from "../questions/sqlite-question-repository";
import { Scheduler } from "../common/scheduler.interface";
import { QuizServer } from "../quiz-server";
import { buildHub, connectClient, HubClient, stopHub } from "../test-support/assembled-hub";
import { startOnFreePort } from "../test-support/hub-on-free-port";
import { buzzerSubOf } from "../games/buzzer-sub";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "./connection-registry";
import { rawDataToString } from "./raw-data-to-string";

// US-015 on the assembled hub: real routes, real pilot and real WebSockets; the scheduler is the only simulated part, a timer being a callback that the test lets expire.
// The clients that the test calls silent do not answer the pings of the hub (autoPong: false).
const ROLES: Record<string, UserRole> = { admin: UserRole.ADMIN, buzzer: UserRole.PLAYER };
const HEARTBEAT_INTERVAL_MS = 30_000;

describe("Heartbeat on the assembled hub", () => {
    let database: Database.Database;
    let server: QuizServer;
    let registry: ConnectionRegistry;
    let heartbeats: (() => void)[];
    let clients: HubClient[];
    let port: number;

    beforeEach(async () => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        database = new Database(":memory:");
        new SqliteQuizRepository(database);
        new SqliteQuestionRepository(database);
        heartbeats = [];
        clients = [];
        registry = new ConnectionRegistry({ now: () => new Date(Date.UTC(2026, 11, 4, 10, 0, 0)) });
        const scheduler: Scheduler = {
            schedule: (callback, delayMs) => {
                if (delayMs === HEARTBEAT_INTERVAL_MS) {
                    heartbeats.push(callback);
                }
                return { cancel: () => { } };
            }
        };
        ({ server, port } = await startOnFreePort(free => buildHub({
            database, port: free, registry, scheduler, clock: { now: () => new Date(Date.UTC(2026, 11, 4, 10, 0, 0)) }, uuids: { generate: () => "019d9a00-0000-7000-8000-000000000001" },
            roles: ROLES, buzzerUsernames: { usernameOf: sub => Promise.resolve(sub) },
            participantResolver: { resolve: (sub: string) => Promise.resolve({ id: sub, username: sub, role: ROLES[sub] ?? UserRole.PLAYER }) }
        })));
    });

    afterEach(async () => {
        await stopHub(clients, server, database);
        vi.restoreAllMocks();
    });

    // The tick of the heartbeat that was scheduled last: the one of the connection that authenticated last, or the next tick of its chain.
    function tick() {
        heartbeats.at(-1)?.();
    }

    function countPings(client: HubClient): { count: () => number } {
        let pings = 0;
        client.socket.on("ping", () => { pings++; });
        return { count: () => pings };
    }

    it("US-015/CA-7 to CA-10 closes a buzzer that does not answer, takes it off the registry and tells the admin, the fourth tick after its last pong at the most", async () => {
        const admin = await connectClient(port, clients, "admin");
        const buzzer = await connectClient(port, clients, "buzzer", { autoPong: false });
        const pings = countPings(buzzer);
        const closing = new Promise<void>(resolve => buzzer.socket.once("close", () => resolve()));

        [1, 2, 3].forEach(() => tick());
        await vi.waitFor(() => expect(pings.count()).toBe(3));
        expect(registry.buzzer(buzzerSubOf("buzzer"))).toBeDefined();
        tick();
        await closing;

        await vi.waitFor(() => expect(admin.inbox.map(message => message.type)).toContain("buzzer_disconnected"));
        expect(registry.buzzer(buzzerSubOf("buzzer"))).toBeUndefined();
        expect(pings.count()).toBe(3);
    });

    it("US-015/CA-5 keeps a buzzer that answers a ping after two unanswered ones: a pong counts the missed pings again from zero", async () => {
        await connectClient(port, clients, "admin");
        const buzzer = await connectClient(port, clients, "buzzer", { autoPong: false });
        const pings = countPings(buzzer);

        [1, 2, 3].forEach(() => tick());
        await vi.waitFor(() => expect(pings.count()).toBe(3));
        buzzer.socket.pong();
        // The hub reads the frames of a socket in order: its answer to this request tells that the pong before it was read.
        const answered = new Promise<void>(resolve => buzzer.socket.on("message", data => { if (rawDataToString(data).includes("game_state_sync")) resolve(); }));
        buzzer.socket.send(JSON.stringify({ type: "request_game_state" }));
        await answered;
        tick();

        await vi.waitFor(() => expect(pings.count()).toBe(4));
        expect(registry.buzzer(buzzerSubOf("buzzer"))).toBeDefined();
    });
});
