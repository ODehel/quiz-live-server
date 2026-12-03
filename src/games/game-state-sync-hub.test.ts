import { createServer } from "node:net";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import authenticationMiddleware from "../authentication/authentication-middleware";
import { TokenRouteConfiguration } from "../authentication/token-route-configuration.interface";
import { UserRepositoryParticipantResolver } from "../authentication/user-repository-participant-resolver";
import { QuestionRouteConfiguration } from "../questions/question-route-configuration.interface";
import { SqliteQuestionRepository } from "../questions/sqlite-question-repository";
import { QuizRouteConfiguration } from "../quizzes/quiz-route-configuration.interface";
import { SqliteQuizRepository } from "../quizzes/sqlite-quiz-repository";
import { QuizServer } from "../quiz-server";
import { SqliteThemeRepository } from "../themes/sqlite-theme-repository";
import { ThemeRouteConfiguration } from "../themes/theme-route-configuration.interface";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { SqliteUserRepository } from "../users/sqlite-user-repository";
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
import { UserRepositoryBuzzerUsernames } from "./user-repository-buzzer-usernames";

// US-019/CA-11 to CA-14 on the assembled hub: the real routes, the real service, the real pilot and the real repositories on an in-memory database, and real WebSockets.
// The clock is the only simulated part, and it stands still until a test moves it; no timer ever ends.
const THEME_ID = "019d6cdd-0000-7000-8000-0000000000a1";
const MCQ_QUIZ_ID = "019d6cdd-0000-7000-8000-000000000a01";
const SPEED_QUIZ_ID = "019d6cdd-0000-7000-8000-000000000c01";
const ADMIN = { authorization: "Bearer admin" };
const T0 = Date.UTC(2026, 10, 30, 10, 0, 0);
const USERS = [
    { id: "admin", username: "quiz_admin", role: UserRole.ADMIN },
    { id: "alice", username: "quiz_buzzer_01", role: UserRole.PLAYER },
    { id: "bob", username: "quiz_buzzer_02", role: UserRole.PLAYER },
    { id: "carl", username: "quiz_buzzer_03", role: UserRole.PLAYER }
];

interface Message {
    type: string;
    [key: string]: unknown;
}

interface Client {
    socket: WebSocket;
    inbox: Message[];
}

let database: Database.Database;
let server: QuizServer;
let clients: Client[];
let port: number;
let nowMs: number;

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

function insertQuiz(id: string, type: "MCQ" | "SPEED", timeLimit: number): void {
    const questionIds = [0, 1].map(position => `${id.slice(0, -2)}${position + 10}`);
    questionIds.forEach(questionId => new SqliteQuestionRepository(database).insert({
        id: questionId, type, theme_id: THEME_ID, title: `Question ${questionId.slice(-4)}`, choices: type === "MCQ" ? ["Paris", "Lyon", "Marseille", "Toulouse"] : [],
        correct_answer: type === "MCQ" ? "Paris" : "Pacifique", level: 1, time_limit: timeLimit, points: 10, image_path: null, audio_path: null,
        created_at: "2026-11-30T08:00:00.000Z", last_updated_at: null
    }));
    new SqliteQuizRepository(database).insert({ id, name: `Quiz ${id.slice(-3)}`, question_ids: questionIds, created_at: "2026-11-30T08:00:00.000Z", last_updated_at: null });
}

function buildServer(): QuizServer {
    const clock = { now: () => new Date(nowMs) };
    const registry = new ConnectionRegistry(clock);
    const uuids = { generate: () => `019d9a00-0000-7000-8000-${String(Math.floor(Math.random() * 1e12)).padStart(12, "0")}` };
    const userRepository = new SqliteUserRepository(database);
    const gameRepository = new SqliteGameRepository(database);
    const connectedBuzzers = new ConnectionRegistryConnectedBuzzers(registry);
    const pilot = new DefaultGamePilot(clock, gameRepository, new RepositoryQuizQuestions(new SqliteQuizRepository(database), new SqliteQuestionRepository(database)), connectedBuzzers, uuids, new UserRepositoryBuzzerUsernames(userRepository));
    const known = (token: string) => USERS.some(user => user.id === token);
    const adminProtection = {
        tokenValidator: { validateToken: known, inspectToken: () => ({ valid: true, reason: "valid" }) },
        tokenDecoder: { decode: (token: string) => ({ role: USERS.find(user => user.id === token)?.role ?? UserRole.PLAYER }) },
        middleware: authenticationMiddleware
    };
    const wsEventReporter = Object.fromEntries(["connected", "tokenExpired", "invalidToken", "authenticationTimeout", "serverFull", "internalError", "authenticated", "disconnected",
        "rateLimited", "messageIgnored", "answerIgnored", "buzzIgnored", "buzzReceived", "scoresSaved"].map(name => [name, vi.fn()])) as unknown as WsEventReporter;
    return new QuizServer({ clock, network: { networkInterfaces: () => ({}) }, uptime: { seconds: () => 0 }, version: "test", port, rateLimitMiddleware: async () => { } }, {} as TokenRouteConfiguration,
        adminProtection as unknown as ThemeRouteConfiguration, {
            registry, gamePilot: pilot, tokenValidator: adminProtection.tokenValidator, scheduler: { schedule: () => ({ cancel: () => { } }) }, subjectExtractor: { extract: token => token },
            participantResolver: new UserRepositoryParticipantResolver(userRepository), expirationExtractor: { extract: () => Date.now() / 1000 + 3600 },
            clock, wsEventReporter, wsConnectionPolicy: new WsConnectionPolicy(), maxConnections: 10
        }, adminProtection as unknown as QuestionRouteConfiguration, adminProtection as unknown as QuizRouteConfiguration, {
            ...adminProtection,
            gameService: new DefaultGameService(clock, uuids, gameRepository, new QuizRepositoryExistenceChecker(new SqliteQuizRepository(database)), new UuidFormatValidator(), connectedBuzzers, pilot)
        });
}

beforeEach(async () => {
    vi.spyOn(console, "log").mockImplementation(() => { });
    database = new Database(":memory:");
    const userRepository = new SqliteUserRepository(database);
    await userRepository.insertAllIfEmpty(USERS.map(user => ({ ...user, password: "x" })));
    new SqliteQuizRepository(database);
    new SqliteQuestionRepository(database);
    clients = [];
    nowMs = T0;
    port = await freePort();
    new SqliteThemeRepository(database).insert({ id: THEME_ID, name: "Géographie", created_at: "2026-11-30T08:00:00.000Z", last_updated_at: null });
    insertQuiz(MCQ_QUIZ_ID, "MCQ", 30);
    insertQuiz(SPEED_QUIZ_ID, "SPEED", 15);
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
        socket.on("message", data => client.inbox.push(JSON.parse(rawDataToString(data)) as Message));
        socket.once("open", () => socket.send(JSON.stringify({ type: "auth", token })));
        socket.once("message", () => resolve(client));
        socket.once("error", reject);
    });
}

// The first message of that type that the client receives after the mark (a number of messages).
function receive(client: Client, type: string, mark: number): Promise<Message> {
    return new Promise(resolve => {
        const check = () => {
            const found = client.inbox.slice(mark).find(message => message.type === type);
            if (found !== undefined) {
                client.socket.off("message", check);
                resolve(found);
            }
        };
        client.socket.on("message", check);
        check();
    });
}

// The client sends the message and waits for the message that the hub sends back.
async function send(client: Client, message: object, answer: string): Promise<Message> {
    const answered = receive(client, answer, client.inbox.length);
    client.socket.send(JSON.stringify(message));
    return answered;
}

function requestGameState(client: Client): Promise<Message> {
    return send(client, { type: "request_game_state" }, "game_state_sync");
}

async function createGame(quizId: string, participants: string[]): Promise<string> {
    const created = await server.inject({ method: "POST", url: "/api/v1/games", headers: { ...ADMIN, "content-type": "application/json" }, payload: JSON.stringify({ quiz_id: quizId, participants }) });
    return created.json<{ id: string }>().id;
}

async function startGame(gameId: string): Promise<void> {
    const started = await server.inject({ method: "POST", url: `/api/v1/games/${gameId}/start`, headers: ADMIN });
    expect(started.statusCode).toBe(200);
}

// Alice's and Bob's buzzers connect, in that order, then a game of the quiz is created for Alice and Bob and started: it is OPEN, on its first question.
async function startGameOf(quizId: string): Promise<{ admin: Client, alice: Client, bob: Client }> {
    const alice = await connect("alice");
    const bob = await connect("bob");
    const admin = await connect("admin");
    await startGame(await createGame(quizId, ["Alice", "Bob"]));
    return { admin, alice, bob };
}

describe("US-019/CA-14 - The answer to request_game_state is the state of the active game, on the assembled hub", () => {
    it("carries the game, its status, its question index, its quiz, its participants with their score and the buzzers connected", async () => {
        const { admin } = await startGameOf(MCQ_QUIZ_ID);

        const state = await requestGameState(admin);

        expect(state).toMatchObject({ type: "game_state_sync", status: "OPEN", question_index: 0, quiz_id: MCQ_QUIZ_ID, connected_buzzers: ["quiz_buzzer_01", "quiz_buzzer_02"] });
        expect(state.game_id).toMatch(/^019d9a00-0000-7000-8000-/);
        expect((state.participants as { order: number, name: string, cumulative_score: number }[]).map(({ order, name, cumulative_score }) => ({ order, name, cumulative_score })))
            .toEqual([{ order: 1, name: "Alice", cumulative_score: 0 }, { order: 2, name: "Bob", cumulative_score: 0 }]);
    });
});

async function openMcqQuestion(admin: Client): Promise<void> {
    await send(admin, { type: "trigger_title" }, "question_title");
    await send(admin, { type: "trigger_choices" }, "question_choices");
}

// Alice answers right and Bob wrong; the question is corrected: Alice earns the 10 points of the question.
async function correctQuestionOf(hall: { admin: Client, alice: Client, bob: Client }): Promise<void> {
    await openMcqQuestion(hall.admin);
    await send(hall.alice, { type: "answer", value: "A" }, "answer_received");
    await send(hall.bob, { type: "answer", value: "B" }, "answer_received");
    await send(hall.admin, { type: "trigger_correction" }, "question_result_summary");
}

describe("US-019/CA-12 and CA-14 - The state of a game whose question was corrected carries the score of each participant, on the assembled hub", () => {
    it("holds the points earned by Alice and none for Bob", async () => {
        const hall = await startGameOf(MCQ_QUIZ_ID);
        await correctQuestionOf(hall);

        const state = await requestGameState(hall.admin);

        expect(state).toMatchObject({ status: "QUESTION_CLOSED", question_index: 0, participants: [{ order: 1, name: "Alice", cumulative_score: 10 }, { order: 2, name: "Bob", cumulative_score: 0 }] });
    });
});

describe("US-019/CA-14 - Each participant of the state of a game carries the username of its buzzer, on the assembled hub", () => {
    it("names the buzzer of a participant whose buzzer left, and holds null for a participant without a buzzer", async () => {
        await connect("alice");
        const bob = await connect("bob");
        const admin = await connect("admin");
        await startGame(await createGame(MCQ_QUIZ_ID, ["Alice", "Bob", "Carl"]));
        const left = receive(admin, "buzzer_disconnected", admin.inbox.length);
        bob.socket.close();
        await left;

        const state = await requestGameState(admin);

        expect(state.connected_buzzers).toEqual(["quiz_buzzer_01"]);
        expect(state.participants).toEqual([
            { order: 1, name: "Alice", cumulative_score: 0, buzzer_username: "quiz_buzzer_01" },
            { order: 2, name: "Bob", cumulative_score: 0, buzzer_username: "quiz_buzzer_02" },
            { order: 3, name: "Carl", cumulative_score: 0, buzzer_username: null }
        ]);
    });
});

describe("US-019/CA-13 - The state of a game whose MCQ question is open carries when the choices were revealed and the time limit, on the assembled hub", () => {
    it("holds started_at and time_limit, and no remaining_seconds", async () => {
        const { admin } = await startGameOf(MCQ_QUIZ_ID);
        await send(admin, { type: "trigger_title" }, "question_title");
        nowMs = T0 + 5_000;
        await send(admin, { type: "trigger_choices" }, "question_choices");
        nowMs = T0 + 12_000;

        const state = await requestGameState(admin);

        expect(state).toMatchObject({ status: "QUESTION_OPEN", started_at: new Date(T0 + 5_000).toISOString(), time_limit: 30 });
        expect(state).not.toHaveProperty("remaining_seconds");
    });
});

function expectNoQuestionTime(state: Message): void {
    expect(state).not.toHaveProperty("started_at");
    expect(state).not.toHaveProperty("time_limit");
    expect(state).not.toHaveProperty("remaining_seconds");
}

describe("US-019/CA-11 and CA-12 - The state of a game with no question open carries no time, on the assembled hub", () => {
    it("holds neither started_at, time_limit nor remaining_seconds when the game is OPEN, QUESTION_CLOSED or QUESTION_TITLE, even after a question was open", async () => {
        const hall = await startGameOf(MCQ_QUIZ_ID);
        expectNoQuestionTime(await requestGameState(hall.admin));
        await correctQuestionOf(hall);
        const closed = await requestGameState(hall.admin);
        hall.admin.socket.send(JSON.stringify({ type: "trigger_next_question" }));
        const open = await requestGameState(hall.admin);
        await send(hall.admin, { type: "trigger_title" }, "question_title");
        const titled = await requestGameState(hall.admin);

        expect([closed.status, open.status, titled.status]).toEqual(["QUESTION_CLOSED", "OPEN", "QUESTION_TITLE"]);
        [closed, open, titled].forEach(expectNoQuestionTime);
    });
});

async function openSpeedQuestion(admin: Client): Promise<void> {
    nowMs = T0 + 1_000;
    await send(admin, { type: "trigger_title" }, "question_open");
}

describe("US-019/CA-13 - The state of a game whose SPEED question is open carries the time that is left, on the assembled hub", () => {
    it.each([[4_600, 11], [5_000, 10]])("holds started_at, time_limit and remaining_seconds, rounded up, when the question ran for %i ms (%i s left)", async (ranMs, left) => {
        const { admin } = await startGameOf(SPEED_QUIZ_ID);
        await openSpeedQuestion(admin);
        nowMs += ranMs;

        const state = await requestGameState(admin);

        expect(state).toMatchObject({ status: "QUESTION_OPEN", started_at: new Date(T0 + 1_000).toISOString(), time_limit: 15, remaining_seconds: left });
    });
});

describe("US-019/CA-13 - The timer of a SPEED question is suspended while a buzzer holds it, in the state of the active game on the assembled hub", () => {
    it("holds the time left when the buzzer buzzed, whatever the time that passed since", async () => {
        const { admin, alice } = await startGameOf(SPEED_QUIZ_ID);
        await openSpeedQuestion(admin);
        nowMs += 3_000;
        await send(alice, { type: "buzz" }, "buzz_accepted");
        nowMs += 7_000;

        const state = await requestGameState(admin);

        expect(state).toMatchObject({ status: "QUESTION_BUZZED", started_at: new Date(T0 + 1_000).toISOString(), time_limit: 15, remaining_seconds: 12 });
    });
});

describe("US-019/CA-13 - The state of a SPEED question put back in play after an invalidation, on the assembled hub", () => {
    it("holds the date the question was started, whatever the invalidation, and the time left, the time before the buzz counted once", async () => {
        const { admin, alice } = await startGameOf(SPEED_QUIZ_ID);
        await openSpeedQuestion(admin);
        nowMs += 3_000;
        await send(alice, { type: "buzz" }, "buzz_accepted");
        nowMs += 2_000;
        await send(admin, { type: "invalidate_answer" }, "buzz_unlocked");
        nowMs += 2_000;

        const state = await requestGameState(admin);

        expect(state).toMatchObject({ status: "QUESTION_OPEN", started_at: new Date(T0 + 1_000).toISOString(), time_limit: 15, remaining_seconds: 10 });
    });
});

describe("US-019/CA-13 (hub restarted) - The state of a game whose question was open before the hub restarted carries no time, on the assembled hub", () => {
    it.each([
        ["MCQ", MCQ_QUIZ_ID, openMcqQuestion],
        ["SPEED", SPEED_QUIZ_ID, openSpeedQuestion]
    ])("holds neither started_at, time_limit nor remaining_seconds for a %s question, which the new hub did not open", async (_type, quizId, open) => {
        const { admin } = await startGameOf(quizId);
        await open(admin);
        clients.forEach(client => client.socket.close());
        await server.stop();
        server = buildServer();
        await server.start();

        const state = await requestGameState(await connect("admin"));

        expect(state).toMatchObject({ status: "QUESTION_OPEN", question_index: 0 });
        expectNoQuestionTime(state);
    });
});

describe("US-019/CA-15 and US-009/CA-29 - The answer to request_game_state holds the buzzers connected only when no game is in progress, on the assembled hub", () => {
    it("holds the buzzers connected only when the active game is PENDING (decision of the slice: the waiting room polls the buzzers)", async () => {
        await connect("alice");
        const admin = await connect("admin");
        await createGame(MCQ_QUIZ_ID, ["Alice", "Bob"]);

        const state = await requestGameState(admin);

        expect(state).toEqual({ type: "game_state_sync", connected_buzzers: ["quiz_buzzer_01"] });
    });
});

describe("US-019/CA-10 and the double sync - The answer to request_game_state, on the assembled hub", () => {
    it("holds the buzzers connected only when there is no game", async () => {
        await connect("alice");
        const admin = await connect("admin");

        const state = await requestGameState(admin);

        expect(state).toEqual({ type: "game_state_sync", connected_buzzers: ["quiz_buzzer_01"] });
    });

    it("is the same, and changes nothing, when the request is sent twice in a row", async () => {
        const { admin } = await startGameOf(SPEED_QUIZ_ID);
        await openSpeedQuestion(admin);

        const first = await requestGameState(admin);
        const second = await requestGameState(admin);

        expect(second).toEqual(first);
        expect(first).toMatchObject({ status: "QUESTION_OPEN", remaining_seconds: 15 });
    });
});
