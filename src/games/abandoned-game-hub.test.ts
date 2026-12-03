import { createServer } from "node:net";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import authenticationMiddleware from "../authentication/authentication-middleware";
import { TokenRouteConfiguration } from "../authentication/token-route-configuration.interface";
import { Scheduler } from "../common/scheduler.interface";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { QuestionRouteConfiguration } from "../questions/question-route-configuration.interface";
import { SqliteQuestionRepository } from "../questions/sqlite-question-repository";
import { QuizRouteConfiguration } from "../quizzes/quiz-route-configuration.interface";
import { SqliteQuizRepository } from "../quizzes/sqlite-quiz-repository";
import { QuizServer } from "../quiz-server";
import { ThemeRouteConfiguration } from "../themes/theme-route-configuration.interface";
import { SqliteThemeRepository } from "../themes/sqlite-theme-repository";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "../websocket/connection-registry";
import { rawDataToString } from "../websocket/raw-data-to-string";
import { WsConnectionPolicy } from "../websocket/ws-connection-policy";
import { WsEventReporter } from "../websocket/ws-event-reporter.interface";
import { ConnectionRegistryConnectedBuzzers } from "./connection-registry-connected-buzzers";
import { DefaultGamePilot } from "./default-game-pilot";
import { DefaultGameService } from "./default-game-service";
import { QuizRepositoryExistenceChecker } from "./quiz-repository-existence-checker";
import { RepositoryQuizQuestions } from "./repository-quiz-questions";
import { SqliteGameRepository } from "./sqlite-game-repository";

// US-010/CA-47 on the assembled hub: the real routes, the real service, the real pilot and the real repositories on an in-memory database, and real WebSockets.
// The clock and the scheduler are the only simulated parts: a timer is a callback that the test lets expire when it chooses.
const THEME_ID = "019d6cdd-0000-7000-8000-0000000000a1";
const ADMIN = { authorization: "Bearer admin" };
const ROLES: Record<string, UserRole> = { admin: UserRole.ADMIN, alice: UserRole.PLAYER, bob: UserRole.PLAYER };

// The tokens are the names of the three clients: any other token is a buzzer's.
function roleOf(token: string): UserRole {
    return ROLES[token] ?? UserRole.PLAYER;
}

interface Timer {
    callback: () => void;
    delayMs: number;
    cancelled: boolean;
}

interface Client {
    socket: WebSocket;
    inbox: { type: string }[];
}

let database: Database.Database;
let server: QuizServer;
let timers: Timer[];
let clients: Client[];
let port: number;
let generated: number;
let ticks: number;

function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const probe = createServer();
        probe.once("error", reject);
        probe.listen(0, () => {
            const { port: free } = probe.address() as { port: number };
            probe.close(() => resolve(free));
        });
    });
}

// A timer that was scheduled and not cancelled, of that delay: the first one, or the one after the first when the test says so.
function timerOf(delayMs: number): Timer {
    const found = timers.find(timer => timer.delayMs === delayMs);
    if (found === undefined) {
        throw new Error(`no timer of ${delayMs} ms was scheduled`);
    }
    return found;
}

// The timer ends, as the scheduler would call it: a timer that was cancelled does not.
function expire(timer: Timer): void {
    if (!timer.cancelled) {
        timer.callback();
    }
}

function insertQuiz(id: string, questions: { type: "MCQ" | "SPEED", timeLimit: number }[]): void {
    const themes = new SqliteThemeRepository(database);
    if (themes.getById(THEME_ID) === undefined) {
        themes.insert({ id: THEME_ID, name: "Géographie", created_at: "2026-11-30T08:00:00.000Z", last_updated_at: null });
    }
    const questionRepository = new SqliteQuestionRepository(database);
    const ids = questions.map(({ type, timeLimit }, position) => {
        const questionId = `${id.slice(0, -2)}${position + 10}`;
        questionRepository.insert({
            id: questionId, type, theme_id: THEME_ID, title: `Question ${id.slice(-3)} number ${position}`, choices: type === "MCQ" ? ["Paris", "Lyon", "Marseille", "Toulouse"] : [],
            correct_answer: type === "MCQ" ? "Paris" : "Pacifique", level: 1, time_limit: timeLimit, points: 10, image_path: null, audio_path: null,
            created_at: "2026-11-30T08:00:00.000Z", last_updated_at: null
        });
        return questionId;
    });
    new SqliteQuizRepository(database).insert({ id, name: `Quiz ${id.slice(-3)}`, question_ids: ids, created_at: "2026-11-30T08:00:00.000Z", last_updated_at: null });
}

function buildServer(): QuizServer {
    const registry = new ConnectionRegistry({ now: () => new Date(Date.UTC(2026, 10, 30, 10, 0, 0, ticks++)) });
    const clock = { now: () => new Date(Date.UTC(2026, 10, 30, 10, 0, 0, ticks++)) };
    const uuids = { generate: () => `019d9a00-0000-7000-8000-${String(++generated).padStart(12, "0")}` };
    const scheduler: Scheduler = {
        schedule: (callback, delayMs) => {
            const timer = { callback, delayMs, cancelled: false };
            timers.push(timer);
            return { cancel: () => { timer.cancelled = true; } };
        }
    };
    const gameRepository = new SqliteGameRepository(database);
    const connectedBuzzers = new ConnectionRegistryConnectedBuzzers(registry);
    const pilot = new DefaultGamePilot(clock, gameRepository, new RepositoryQuizQuestions(new SqliteQuizRepository(database), new SqliteQuestionRepository(database)), connectedBuzzers, uuids, { usernameOf: sub => Promise.resolve(sub) });
    const adminProtection = {
        tokenValidator: { validateToken: (token: string) => token in ROLES, inspectToken: () => ({ valid: true, reason: "valid" }) },
        tokenDecoder: { decode: (token: string) => ({ role: roleOf(token) }) },
        middleware: authenticationMiddleware
    };
    const wsEventReporter = Object.fromEntries(["connected", "tokenExpired", "invalidToken", "authenticationTimeout", "serverFull", "internalError", "authenticated", "disconnected",
        "rateLimited", "messageIgnored", "answerIgnored", "buzzIgnored", "buzzReceived", "scoresSaved"].map(name => [name, vi.fn()])) as unknown as WsEventReporter;
    return new QuizServer({ clock, network: { networkInterfaces: () => ({}) }, uptime: { seconds: () => 0 }, version: 'test', port, rateLimitMiddleware: async () => { } }, {} as TokenRouteConfiguration,
        adminProtection as unknown as ThemeRouteConfiguration, {
            registry, gamePilot: pilot, tokenValidator: adminProtection.tokenValidator, scheduler, subjectExtractor: { extract: token => token },
            participantResolver: { resolve: (sub: string) => Promise.resolve({ id: sub, username: sub, role: roleOf(sub) }) }, expirationExtractor: { extract: () => Date.now() / 1000 + 3600 },
            clock, wsEventReporter, wsConnectionPolicy: new WsConnectionPolicy(), maxConnections: 10
        }, adminProtection as unknown as QuestionRouteConfiguration, adminProtection as unknown as QuizRouteConfiguration, {
            ...adminProtection,
            gameService: new DefaultGameService(clock, uuids, gameRepository, new QuizRepositoryExistenceChecker(new SqliteQuizRepository(database)), new UuidFormatValidator(), connectedBuzzers, pilot)
        });
}

beforeEach(async () => {
    vi.spyOn(console, "log").mockImplementation(() => { });
    database = new Database(":memory:");
    new SqliteQuizRepository(database);
    new SqliteQuestionRepository(database);
    timers = [];
    clients = [];
    generated = 0;
    ticks = 0;
    port = await freePort();
    insertQuiz("019d6cdd-0000-7000-8000-000000000a01", [{ type: "MCQ", timeLimit: 30 }, { type: "MCQ", timeLimit: 30 }]);
    insertQuiz("019d6cdd-0000-7000-8000-000000000b01", [{ type: "MCQ", timeLimit: 45 }, { type: "MCQ", timeLimit: 45 }]);
    insertQuiz("019d6cdd-0000-7000-8000-000000000c01", [{ type: "SPEED", timeLimit: 15 }, { type: "SPEED", timeLimit: 15 }]);
    insertQuiz("019d6cdd-0000-7000-8000-000000000d01", [{ type: "SPEED", timeLimit: 20 }, { type: "SPEED", timeLimit: 20 }]);
    server = buildServer();
    await server.start();
});

afterEach(async () => {
    clients.forEach(client => client.socket.close());
    await server.stop();
    database.close();
    vi.restoreAllMocks();
});

function connect(token: string): Promise<Client> {
    return new Promise((resolve, reject) => {
        const socket = new WebSocket(`ws://localhost:${port}/ws`);
        const client: Client = { socket, inbox: [] };
        clients.push(client);
        socket.on("message", data => client.inbox.push(JSON.parse(rawDataToString(data)) as { type: string }));
        socket.once("open", () => socket.send(JSON.stringify({ type: "auth", token })));
        socket.once("message", () => resolve(client));
        socket.once("error", reject);
    });
}

// Resolves with what the client received after the mark (a number of messages), up to the first message of that type.
function receiveUntil(client: Client, type: string, mark: number = client.inbox.length): Promise<string[]> {
    return new Promise(resolve => {
        const check = () => {
            const seen = client.inbox.slice(mark).map(message => message.type).filter(seenType => seenType !== "buzzer_connected");
            const end = seen.indexOf(type);
            if (end !== -1) {
                client.socket.off("message", check);
                resolve(seen.slice(0, end + 1));
            }
        };
        client.socket.on("message", check);
        check();
    });
}

// What the client received after the mark, told by a request that the hub answers in order: a message that the hub sent before is in it, one it did not send is not.
async function receivedSince(client: Client, mark: number = client.inbox.length): Promise<string[]> {
    const received = receiveUntil(client, "game_state_sync", mark);
    client.socket.send(JSON.stringify({ type: "request_game_state" }));
    return (await received).filter(type => type !== "game_state_sync");
}

async function post(url: string, payload?: object) {
    return server.inject({ method: "POST", url, headers: { ...ADMIN, "content-type": "application/json" }, payload: payload === undefined ? undefined : JSON.stringify(payload) });
}

// A game of the quiz is created for Alice and Bob and started, with the buzzers connected: alice's is the first one connected, so Alice's.
async function startGameOf(quizId: string): Promise<string> {
    const created = await post("/api/v1/games", { quiz_id: quizId, participants: ["Alice", "Bob"] });
    const { id } = created.json<{ id: string }>();
    const started = await server.inject({ method: "POST", url: `/api/v1/games/${id}/start`, headers: ADMIN });
    expect(started.statusCode).toBe(200);
    return id;
}

function statusOf(gameId: string): unknown {
    return database.prepare("SELECT GAM_STATUS FROM T_GAME_GAM WHERE GAM_ID = ?").pluck().get(gameId);
}

interface Hall {
    admin: Client;
    alice: Client;
    bob: Client;
}

async function seatHall(): Promise<Hall> {
    const alice = await connect("alice");
    const bob = await connect("bob");
    const admin = await connect("admin");
    return { admin, alice, bob };
}

// Every message sent so far has reached its client: what each client receives after the marks is what the hub sends from now on.
async function settle(hall: Hall): Promise<Record<keyof Hall, number>> {
    await Promise.all([hall.admin, hall.alice, hall.bob].map(client => receivedSince(client)));
    return { admin: hall.admin.inbox.length, alice: hall.alice.inbox.length, bob: hall.bob.inbox.length };
}

async function triggerAndWait(hall: Hall, trigger: string, until: string): Promise<void> {
    const reception = receiveUntil(hall.admin, until);
    hall.admin.socket.send(JSON.stringify({ type: trigger }));
    await reception;
}

async function openMcqQuestion(hall: Hall): Promise<void> {
    await triggerAndWait(hall, "trigger_title", "question_title");
    await triggerAndWait(hall, "trigger_choices", "question_choices");
}

async function abandon(gameId: string): Promise<void> {
    const response = await server.inject({ method: "DELETE", url: `/api/v1/games/${gameId}`, headers: ADMIN });
    expect(response.statusCode).toBe(204);
}

describe("US-010/CA-47 - The timer of a game that was abandoned does not act on the question of the game that follows, on the assembled hub", () => {
    it("lets the answers go on, and sends no timer_end, when the timer of the MCQ question of the deleted game ends after the first question of the new game opened", async () => {
        const hall = await seatHall();
        const first = await startGameOf("019d6cdd-0000-7000-8000-000000000a01");
        await openMcqQuestion(hall);
        const abandonedTimer = timerOf(30_000);
        await abandon(first);
        const second = await startGameOf("019d6cdd-0000-7000-8000-000000000b01");
        await openMcqQuestion(hall);
        expect(abandonedTimer.cancelled).toBe(false);
        const marks = await settle(hall);

        expire(abandonedTimer);
        hall.alice.socket.send(JSON.stringify({ type: "answer", value: "A" }));

        expect(await receivedSince(hall.alice, marks.alice)).toEqual(["answer_received"]);
        expect(await receivedSince(hall.bob, marks.bob)).toEqual([]);
        expect(await receivedSince(hall.admin, marks.admin)).toEqual(["player_answered"]);
        expect(statusOf(second)).toBe("QUESTION_OPEN");
    });
    it("still ends the question of the new game, and tells everyone, when its own timer ends", async () => {
        const hall = await seatHall();
        const first = await startGameOf("019d6cdd-0000-7000-8000-000000000a01");
        await openMcqQuestion(hall);
        await abandon(first);
        await startGameOf("019d6cdd-0000-7000-8000-000000000b01");
        await openMcqQuestion(hall);
        const marks = await settle(hall);

        expire(timerOf(45_000));

        expect(await receivedSince(hall.admin, marks.admin)).toEqual(["timer_end"]);
        expect(await receivedSince(hall.alice, marks.alice)).toEqual(["timer_end"]);
        expect(await receivedSince(hall.bob, marks.bob)).toEqual(["timer_end"]);
        hall.alice.socket.send(JSON.stringify({ type: "answer", value: "A" }));
        expect(await receivedSince(hall.alice)).toEqual([]);
    });
    it("sends nothing to the buzzers nor to the admin when the timer of the deleted game ends before any question of the new game opened", async () => {
        const hall = await seatHall();
        const first = await startGameOf("019d6cdd-0000-7000-8000-000000000a01");
        await openMcqQuestion(hall);
        const abandonedTimer = timerOf(30_000);
        await abandon(first);
        await startGameOf("019d6cdd-0000-7000-8000-000000000b01");
        const marks = await settle(hall);

        expire(abandonedTimer);

        expect(await receivedSince(hall.alice, marks.alice)).toEqual([]);
        expect(await receivedSince(hall.bob, marks.bob)).toEqual([]);
        expect(await receivedSince(hall.admin, marks.admin)).toEqual([]);
    });
    it("leaves the SPEED question of the new game open to the buzzes, and sends no timer_end nor result, when the timer of the SPEED question of the deleted game ends", async () => {
        const hall = await seatHall();
        const first = await startGameOf("019d6cdd-0000-7000-8000-000000000c01");
        await triggerAndWait(hall, "trigger_title", "question_open");
        const abandonedTimer = timerOf(15_000);
        await abandon(first);
        const second = await startGameOf("019d6cdd-0000-7000-8000-000000000d01");
        await triggerAndWait(hall, "trigger_title", "question_open");
        const marks = await settle(hall);

        expire(abandonedTimer);
        hall.alice.socket.send(JSON.stringify({ type: "buzz" }));

        expect(await receivedSince(hall.alice, marks.alice)).toEqual(["buzz_accepted"]);
        expect(statusOf(second)).toBe("QUESTION_BUZZED");
        expect(await receivedSince(hall.bob, marks.bob)).toEqual(["buzz_locked"]);
        expect(await receivedSince(hall.admin, marks.admin)).toEqual(["buzz_locked"]);
    });
    it("still closes the SPEED question of the new game, and tells everyone, when its own timer ends", async () => {
        const hall = await seatHall();
        const first = await startGameOf("019d6cdd-0000-7000-8000-000000000c01");
        await triggerAndWait(hall, "trigger_title", "question_open");
        await abandon(first);
        const second = await startGameOf("019d6cdd-0000-7000-8000-000000000d01");
        await triggerAndWait(hall, "trigger_title", "question_open");
        const marks = await settle(hall);

        expire(timerOf(20_000));

        expect(await receivedSince(hall.bob, marks.bob)).toEqual(["timer_end", "question_result"]);
        expect(statusOf(second)).toBe("QUESTION_CLOSED");
    });
});

describe("US-010/CA-47 - A game that was deleted leaves the hub without a question to answer, on the assembled hub", () => {
    it("ignores an answer to the MCQ question of the game deleted: nobody is told", async () => {
        const hall = await seatHall();
        const first = await startGameOf("019d6cdd-0000-7000-8000-000000000a01");
        await openMcqQuestion(hall);
        await abandon(first);
        const marks = await settle(hall);

        hall.alice.socket.send(JSON.stringify({ type: "answer", value: "A" }));

        expect(await receivedSince(hall.alice, marks.alice)).toEqual([]);
        expect(await receivedSince(hall.admin, marks.admin)).toEqual([]);
    });
});
