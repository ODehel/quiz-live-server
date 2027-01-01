import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { UserRepositoryParticipantResolver } from "../authentication/user-repository-participant-resolver";
import { SqliteQuestionRepository } from "../questions/sqlite-question-repository";
import { SqliteQuizRepository } from "../quizzes/sqlite-quiz-repository";
import { QuizServer } from "../quiz-server";
import { SqliteSoundRepository } from "../sounds/sqlite-sound-repository";
import { buildHub, connectClient, stopHub, HubClient, HubMessage } from "../test-support/assembled-hub";
import { startOnFreePort } from "../test-support/hub-on-free-port";
import { SqliteThemeRepository } from "../themes/sqlite-theme-repository";
import { SqliteUserRepository } from "../users/sqlite-user-repository";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "../websocket/connection-registry";
import { rawDataToString } from "../websocket/raw-data-to-string";
import { SqliteGameRepository } from "./sqlite-game-repository";
import { UserRepositoryBuzzerUsernames } from "./user-repository-buzzer-usernames";
import { gameIdOf } from "./game-id";
import { quizIdOf } from "../quizzes/quiz-id";
import { questionIdOf } from "../questions/question-id";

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

type Message = HubMessage;
type Client = HubClient;

let database: Database.Database;
let server: QuizServer;
let clients: Client[];
let port: number;
let nowMs: number;

function insertQuiz(id: string, type: "MCQ" | "SPEED", timeLimit: number): void {
    const questionIds = [0, 1].map(position => questionIdOf(`${id.slice(0, -2)}${position + 10}`));
    questionIds.forEach(questionId => new SqliteQuestionRepository(database).insert({
        id: questionId, type, theme_id: THEME_ID, title: `Question ${questionId.slice(-4)}`, choices: type === "MCQ" ? ["Paris", "Lyon", "Marseille", "Toulouse"] : [],
        correct_answer: type === "MCQ" ? "Paris" : "Pacifique", level: 1, time_limit: timeLimit, points: 10, image_path: null, audio_path: null,
        created_at: "2026-11-30T08:00:00.000Z", last_updated_at: null
    }));
    new SqliteQuizRepository(database).insert({ id: quizIdOf(id), name: `Quiz ${id.slice(-3)}`, question_ids: questionIds, created_at: "2026-11-30T08:00:00.000Z", last_updated_at: null });
}

function buildServer(port: number, maxConnections?: number): QuizServer {
    const clock = { now: () => new Date(nowMs) };
    const userRepository = new SqliteUserRepository(database);
    return buildHub({
        database, port, clock, registry: new ConnectionRegistry(clock), scheduler: { schedule: () => ({ cancel: () => { } }) },
        uuids: { generate: () => `019d9a00-0000-7000-8000-${String(Math.floor(Math.random() * 1e12)).padStart(12, "0")}` },
        roles: Object.fromEntries(USERS.map(user => [user.id, user.role])), participantResolver: new UserRepositoryParticipantResolver(userRepository),
        buzzerUsernames: new UserRepositoryBuzzerUsernames(userRepository), maxConnections
    });
}

// A new hub on a free port of its own: a hub started again does not keep the port of the one it replaces.
async function startServer(maxConnections?: number): Promise<void> {
    ({ server, port } = await startOnFreePort(free => buildServer(free, maxConnections)));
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
    new SqliteThemeRepository(database).insert({ id: THEME_ID, name: "Géographie", created_at: "2026-11-30T08:00:00.000Z", last_updated_at: null });
    insertQuiz(MCQ_QUIZ_ID, "MCQ", 30);
    insertQuiz(SPEED_QUIZ_ID, "SPEED", 15);
    await startServer();
});

afterEach(async () => {
    await stopHub(clients, server, database);
    vi.restoreAllMocks();
});

const connect = (token: string): Promise<Client> => connectClient(port, clients, token);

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

// A game is put IN_ERROR in the database: nothing in the hub does it yet.
async function createGameInError(): Promise<string> {
    const gameId = await createGame(MCQ_QUIZ_ID, ["Alice", "Bob"]);
    database.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'IN_ERROR' WHERE GAM_ID = ?").run(gameId);
    return gameId;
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

describe("US-019/CA-13 - The state of a game whose MCQ question is open carries when the choices were revealed and the time that is left, on the assembled hub", () => {
    it.each([[7_000, 23], [7_001, 23], [29_999, 1], [30_000, 0], [45_000, 0]])("holds started_at, time_limit and remaining_seconds, rounded up and never below 0, when the question ran for %i ms (%i s left)", async (ranMs, left) => {
        const { admin } = await startGameOf(MCQ_QUIZ_ID);
        await send(admin, { type: "trigger_title" }, "question_title");
        nowMs = T0 + 5_000;
        await send(admin, { type: "trigger_choices" }, "question_choices");
        nowMs = T0 + 5_000 + ranMs;

        const state = await requestGameState(admin);

        expect(state).toMatchObject({ status: "QUESTION_OPEN", started_at: new Date(T0 + 5_000).toISOString(), time_limit: 30, remaining_seconds: left });
    });
});

const TOLD_TO_THE_ADMIN_ONLY = ["player_answers", "all_answered", "buzz_holder", "invalidated_orders", "question_result_summary"];

// What the state tells the admin of the question, beyond the game and its time.
function questionToldBy(state: Message): Partial<Message> {
    return Object.fromEntries(Object.entries(state).filter(([key]) => TOLD_TO_THE_ADMIN_ONLY.includes(key)));
}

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
        await startServer();

        const state = await requestGameState(await connect("admin"));

        expect(state).toMatchObject({ status: "QUESTION_OPEN", question_index: 0 });
        expectNoQuestionTime(state);
        expect(questionToldBy(state)).toEqual({});
    });
});

describe("US-019/CA-55 - The state of a game whose MCQ question is open tells the admin the answers received, on the assembled hub", () => {
    it("holds no answer and all_answered: false before the first answer", async () => {
        const { admin } = await startGameOf(MCQ_QUIZ_ID);
        await openMcqQuestion(admin);

        expect(questionToldBy(await requestGameState(admin))).toEqual({ player_answers: [], all_answered: false });
    });

    it("holds each answer as player_answered told it, by order of the participants, to an admin that authenticates in the middle of the question", async () => {
        const { admin, alice, bob } = await startGameOf(MCQ_QUIZ_ID);
        await openMcqQuestion(admin);
        nowMs += 2_000;
        const bobAnswered = await answerOf(bob, "B", admin);

        const afterOne = await receive(await connect("admin"), "game_state_sync", 0);
        nowMs += 1_000;
        const adminAgain = await connect("admin");
        const aliceAnswered = await answerOf(alice, "A", adminAgain);
        const afterAll = await receive(await connect("admin"), "game_state_sync", 0);

        expect(questionToldBy(afterOne)).toEqual({ player_answers: [bobAnswered], all_answered: false });
        expect(questionToldBy(afterAll)).toEqual({ player_answers: [aliceAnswered, bobAnswered], all_answered: true });
        expect(bobAnswered).toEqual({ participant_order: 2, participant_name: "Bob", answer: "B", time_ms: 2_000 });
    });
});

// The buzzer answers, and the admin is told: the fields of player_answered without its type.
async function answerOf(buzzer: Client, value: string, admin: Client): Promise<object> {
    const told = receive(admin, "player_answered", admin.inbox.length);
    buzzer.socket.send(JSON.stringify({ type: "answer", value }));
    const { type, ...answer } = await told;
    expect(type).toBe("player_answered");
    return answer;
}

describe("US-019/CA-56 - The state of a game whose SPEED question is open tells the admin who holds it and who is out of it, on the assembled hub", () => {
    it("holds nobody while nobody has buzzed", async () => {
        const { admin } = await startGameOf(SPEED_QUIZ_ID);
        await openSpeedQuestion(admin);

        expect(questionToldBy(await requestGameState(admin))).toEqual({ buzz_holder: null, invalidated_orders: [] });
    });

    it("names the buzzer as buzz_locked told it, then the participant invalidated, to an admin that authenticates in the middle of the question", async () => {
        const { admin, alice, bob } = await startGameOf(SPEED_QUIZ_ID);
        await openSpeedQuestion(admin);
        const holder = { buzzer_username: "quiz_buzzer_02", participant_order: 2, participant_name: "Bob" };
        const locked = await buzzOf(bob, admin);

        const buzzed = await receive(await connect("admin"), "game_state_sync", 0);
        const adminAgain = await connect("admin");
        await send(adminAgain, { type: "invalidate_answer" }, "buzz_unlocked");
        const reopened = await requestGameState(adminAgain);
        await buzzOf(alice, adminAgain);
        const buzzedAgain = await requestGameState(adminAgain);

        expect(locked).toEqual({ type: "buzz_locked", ...holder, remaining_seconds: 15 });
        expect(buzzed).toMatchObject({ status: "QUESTION_BUZZED", remaining_seconds: 15 });
        expect(questionToldBy(buzzed)).toEqual({ buzz_holder: holder, invalidated_orders: [] });
        expect(questionToldBy(reopened)).toEqual({ buzz_holder: null, invalidated_orders: [2] });
        expect(questionToldBy(buzzedAgain)).toEqual({ buzz_holder: { buzzer_username: "quiz_buzzer_01", participant_order: 1, participant_name: "Alice" }, invalidated_orders: [2] });
    });
});

// The buzzer buzzes, and the admin is told who holds the question.
function buzzOf(buzzer: Client, admin: Client): Promise<Message> {
    const told = receive(admin, "buzz_locked", admin.inbox.length);
    buzzer.socket.send(JSON.stringify({ type: "buzz" }));
    return told;
}

// Alice's buzz is invalidated, then Bob's is validated or invalidated too: nobody is left and the question closes.
async function closeSpeedQuestion(hall: { admin: Client, alice: Client, bob: Client }, lastDecision: "validate_answer" | "invalidate_answer"): Promise<Message> {
    await openSpeedQuestion(hall.admin);
    await buzzOf(hall.alice, hall.admin);
    await send(hall.admin, { type: "invalidate_answer" }, "buzz_unlocked");
    nowMs += 2_000;
    await buzzOf(hall.bob, hall.admin);
    return send(hall.admin, { type: lastDecision }, "question_result_summary");
}

describe("US-019/CA-57 - The state of a game whose question is closed tells the admin its result, on the assembled hub", () => {
    it.each([
        ["an MCQ", MCQ_QUIZ_ID, async (hall: { admin: Client, alice: Client, bob: Client }) => {
            await correctQuestionOf(hall);
            return receive(hall.admin, "question_result_summary", 0);
        }, { correct_answer: "A" }],
        ["a SPEED question won", SPEED_QUIZ_ID, (hall: { admin: Client, alice: Client, bob: Client }) => closeSpeedQuestion(hall, "validate_answer"), { winner: { participant_name: "Bob" } }],
        ["a SPEED question that nobody won", SPEED_QUIZ_ID, (hall: { admin: Client, alice: Client, bob: Client }) => closeSpeedQuestion(hall, "invalidate_answer"), { winner: null }]
    ])("holds the summary that question_result_summary carried for %s, to an admin that authenticates afterwards", async (_name, quizId, close, expected) => {
        const summary = await close(await startGameOf(quizId));

        const state = await receive(await connect("admin"), "game_state_sync", 0);

        expect(state.status).toBe("QUESTION_CLOSED");
        expect({ type: "question_result_summary", ...questionToldBy(state).question_result_summary as object }).toEqual(summary);
        expect(summary).toMatchObject(expected);
        expect(Object.keys(questionToldBy(state))).toEqual(["question_result_summary"]);
    });

    it("holds nothing of the question before once the next one is to come, then announced", async () => {
        const hall = await startGameOf(MCQ_QUIZ_ID);
        await correctQuestionOf(hall);
        hall.admin.socket.send(JSON.stringify({ type: "trigger_next_question" }));
        const open = await requestGameState(hall.admin);
        await send(hall.admin, { type: "trigger_title" }, "question_title");
        const titled = await requestGameState(hall.admin);

        expect([open.status, titled.status]).toEqual(["OPEN", "QUESTION_TITLE"]);
        expect([open, titled].map(questionToldBy)).toEqual([{}, {}]);
    });
});

describe("US-019/CA-58 - A buzzer that asks for the state of the game is not told the answers, the buzz nor the result, on the assembled hub", () => {
    it("holds nothing of the answers received while an MCQ is open", async () => {
        const { admin, alice, bob } = await startGameOf(MCQ_QUIZ_ID);
        await openMcqQuestion(admin);
        await send(alice, { type: "answer", value: "A" }, "answer_received");

        const state = await requestGameState(bob);

        expect(state).toMatchObject({ status: "QUESTION_OPEN", remaining_seconds: 30 });
        expect(questionToldBy(state)).toEqual({});
    });

    it("holds nothing of the result once the question is corrected", async () => {
        const hall = await startGameOf(MCQ_QUIZ_ID);
        await correctQuestionOf(hall);

        const state = await requestGameState(hall.bob);

        expect(state).toMatchObject({ status: "QUESTION_CLOSED" });
        expect(questionToldBy(state)).toEqual({});
    });

    it("holds nothing of the buzz while a buzzer holds a SPEED question", async () => {
        const { admin, alice, bob } = await startGameOf(SPEED_QUIZ_ID);
        await openSpeedQuestion(admin);
        await buzzOf(alice, admin);

        const state = await requestGameState(bob);

        expect(state).toMatchObject({ status: "QUESTION_BUZZED" });
        expect(questionToldBy(state)).toEqual({});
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

describe("US-019/CA-11, CA-12 and CA-14 - The admin that authenticates while a game is in progress is sent its state after auth_success, on the assembled hub", () => {
    it.each([
        ["OPEN", async () => { await startGameOf(MCQ_QUIZ_ID); }, { status: "OPEN" }],
        ["a SPEED question open", async () => { await openSpeedQuestion((await startGameOf(SPEED_QUIZ_ID)).admin); nowMs += 4_600; }, { status: "QUESTION_OPEN", time_limit: 15, remaining_seconds: 11 }]
    ])("sends, once the game is %s, the state that request_game_state answers, after auth_success", async (_name, play, expected) => {
        await play();

        const admin = await connect("admin");
        const pushed = await receive(admin, "game_state_sync", 0);
        const answered = await requestGameState(admin);

        expect(admin.inbox[0]?.type).toBe("auth_success");
        expect(admin.inbox.findIndex(message => message.type === "game_state_sync")).toBeGreaterThan(0);
        expect(pushed).toMatchObject(expected);
        expect(pushed).toEqual(answered);
    });
});

// The messages of the type that the client holds once the hub has answered a request that it sends after its authentication: any push came before the answer.
async function syncsAfterRequest(client: Client): Promise<Message[]> {
    await requestGameState(client);
    return client.inbox.filter(message => message.type === "game_state_sync");
}

describe("US-019/CA-10 and CA-15 - The admin that authenticates while no game is in progress is sent no state, on the assembled hub", () => {
    it("holds only the answer to its request when there is no game", async () => {
        const admin = await connect("admin");

        expect(await syncsAfterRequest(admin)).toEqual([{ type: "game_state_sync", connected_buzzers: [] }]);
    });

    it("holds only the answer to its request when the game is PENDING", async () => {
        await createGame(MCQ_QUIZ_ID, ["Alice", "Bob"]);
        const admin = await connect("admin");

        expect(await syncsAfterRequest(admin)).toEqual([{ type: "game_state_sync", connected_buzzers: [] }]);
    });
});

describe("US-019/CA-10 - A buzzer that authenticates while a game is in progress is sent no state, on the assembled hub", () => {
    it("holds only the answer to its request", async () => {
        await startGameOf(MCQ_QUIZ_ID);
        const carl = await connect("carl");

        expect(await syncsAfterRequest(carl)).toHaveLength(1);
    });
});

describe("US-019/CA-11 - The admin that authenticates while a game is in progress is sent its state immediately after auth_success, on the assembled hub", () => {
    it("holds game_state_sync as the second message it receives, before the notice of its own connection and all_answered", async () => {
        await startGameOf(MCQ_QUIZ_ID);

        const admin = await connect("admin");
        await receive(admin, "game_state_sync", 0);

        expect(admin.inbox.slice(0, 2).map(message => message.type)).toEqual(["auth_success", "game_state_sync"]);
    });
});

// The two questions of the quiz are played and corrected, then the game ends: Alice earned 20 points, Bob none, and game_completed was sent.
async function playGameToItsEnd(hall: { admin: Client, alice: Client, bob: Client }): Promise<Message> {
    await correctQuestionOf(hall);
    hall.admin.socket.send(JSON.stringify({ type: "trigger_next_question" }));
    await correctQuestionOf(hall);
    return send(hall.admin, { type: "trigger_next_question" }, "game_completed");
}

describe("US-019/CA-15 - The state of a game that is COMPLETED, when no game is active, is sent to the admin that requests it, on the assembled hub", () => {
    it("carries the game, its participants, the buzzers connected and the final ranking that game_completed carried", async () => {
        const hall = await startGameOf(MCQ_QUIZ_ID);
        const completed = await playGameToItsEnd(hall);

        const state = await requestGameState(hall.admin);

        expect(state).toMatchObject({
            type: "game_state_sync", status: "COMPLETED", question_index: 1, quiz_id: MCQ_QUIZ_ID, connected_buzzers: ["quiz_buzzer_01", "quiz_buzzer_02"],
            participants: [{ order: 1, name: "Alice", cumulative_score: 20, buzzer_username: "quiz_buzzer_01" }, { order: 2, name: "Bob", cumulative_score: 0, buzzer_username: "quiz_buzzer_02" }]
        });
        expect(completed.ranking).toMatchObject(state.ranking as object);
        expect(state.ranking).toMatchObject([{ rank: 1, participant_name: "Alice", cumulative_score: 20 }, { rank: 2, participant_name: "Bob", cumulative_score: 0 }]);
        expectNoQuestionTime(state);
    });
});

describe("US-019/CA-15 - The state of a game that is IN_ERROR, when no game is active, is sent to the admin that requests it, on a prepared database", () => {
    it("carries the game and its participants, and no ranking and no question time", async () => {
        await connect("alice");
        const admin = await connect("admin");
        const gameId = await createGameInError();

        const state = await requestGameState(admin);

        expect(state).toEqual({
            type: "game_state_sync", game_id: gameId, status: "IN_ERROR", question_index: 0, quiz_id: MCQ_QUIZ_ID, connected_buzzers: ["quiz_buzzer_01"],
            participants: [{ order: 1, name: "Alice", cumulative_score: 0, buzzer_username: null }, { order: 2, name: "Bob", cumulative_score: 0, buzzer_username: null }]
        });
    });
});

// The state that the admin was sent as the second message it received, after auth_success: it is the one that its request is answered.
async function pushedAfterAuthSuccess(admin: Client): Promise<Message> {
    const [pushed, answered] = await syncsAfterRequest(admin);
    expect(admin.inbox.slice(0, 2).map(message => message.type)).toEqual(["auth_success", "game_state_sync"]);
    expect(pushed).toEqual(answered);
    return pushed ?? { type: "missing" };
}

describe("US-019/CA-10 and CA-15 - The admin that authenticates when no game is active and the last one is over is sent its state after auth_success, on the assembled hub", () => {
    it("sends, once the game is COMPLETED, the state that request_game_state answers, as the second message", async () => {
        await playGameToItsEnd(await startGameOf(MCQ_QUIZ_ID));

        const pushed = await pushedAfterAuthSuccess(await connect("admin"));

        expect(pushed).toMatchObject({ status: "COMPLETED", ranking: [{ rank: 1, participant_name: "Alice" }, { rank: 2, participant_name: "Bob" }] });
    });

    it("sends, once the game is IN_ERROR in the database, its state without ranking", async () => {
        const gameId = await createGameInError();

        const pushed = await pushedAfterAuthSuccess(await connect("admin"));

        expect(pushed).toMatchObject({ game_id: gameId, status: "IN_ERROR" });
        expect(pushed).not.toHaveProperty("ranking");
    });
});

// A game of the quiz that is over, written in the database as it is, with one participant of the given name and the date it was created.
function insertCompletedGame(id: string, createdAt: string, participant: string): void {
    new SqliteGameRepository(database).insertIfNoActiveGame({
        id: gameIdOf(id), quiz_id: quizIdOf(MCQ_QUIZ_ID), status: "COMPLETED", created_at: createdAt, last_updated_at: null, participants: [{ order: 1, name: participant }]
    });
}

function lastParticipantName(state: Message): unknown {
    return (state.participants as { name: string }[])[0]?.name;
}

describe("US-019/CA-15 - The game whose state is sent is the last one created, on the assembled hub", () => {
    it("is the game created after the others, whatever the order they were written in and their ids", async () => {
        insertCompletedGame("019d9a00-0000-7000-8000-000000000002", "2026-11-30T09:00:00.000Z", "Older");
        insertCompletedGame("019d9a00-0000-7000-8000-000000000001", "2026-11-30T10:00:00.000Z", "Newer");
        insertCompletedGame("019d9a00-0000-7000-8000-000000000003", "2026-11-30T08:00:00.000Z", "Oldest");
        const admin = await connect("admin");

        expect(lastParticipantName(await requestGameState(admin))).toBe("Newer");
    });
});

describe("US-019/CA-15 - Two games created at the same instant, the one whose state is sent is the one with the greater id, on the assembled hub", () => {
    it("is the greater id, whatever the order they were written in", async () => {
        insertCompletedGame("019d9a00-0000-7000-8000-000000000001", "2026-11-30T10:00:00.000Z", "Lower id");
        insertCompletedGame("019d9a00-0000-7000-8000-000000000003", "2026-11-30T10:00:00.000Z", "Greater id");
        insertCompletedGame("019d9a00-0000-7000-8000-000000000002", "2026-11-30T09:00:00.000Z", "Older");
        const admin = await connect("admin");

        expect(lastParticipantName(await requestGameState(admin))).toBe("Greater id");
    });
});

describe("US-019/CA-15 and decision #117 - A game that is PENDING keeps the last game over from being told, whatever its age, on the assembled hub", () => {
    it("sends the admin nothing at its authentication and answers its request with the buzzers connected only", async () => {
        await playGameToItsEnd(await startGameOf(MCQ_QUIZ_ID));
        await createGame(MCQ_QUIZ_ID, ["Carl"]);

        const admin = await connect("admin");

        expect(await syncsAfterRequest(admin)).toEqual([{ type: "game_state_sync", connected_buzzers: ["quiz_buzzer_01", "quiz_buzzer_02"] }]);
    });
});

describe("US-019/CA-20 - A buzzer is never sent the state of a game that is over, on the assembled hub", () => {
    it.each([
        ["COMPLETED", async () => { await playGameToItsEnd(await startGameOf(MCQ_QUIZ_ID)); }, ["quiz_buzzer_01", "quiz_buzzer_02", "quiz_buzzer_03"]],
        ["IN_ERROR", async () => { await createGameInError(); }, ["quiz_buzzer_03"]]
    ])("sends it nothing at its authentication and answers its request with the buzzers connected only once the last game is %s", async (_status, play, buzzers) => {
        await play();

        const carl = await connect("carl");

        expect(await syncsAfterRequest(carl)).toEqual([{ type: "game_state_sync", connected_buzzers: buzzers }]);
    });
});

// A buzzer that authenticates again while the game is in progress: the connection it had, if any, is replaced. It holds what it received once game_resumed came.
async function reconnect(token: string): Promise<Client> {
    const client = await connect(token);
    await receive(client, "game_resumed", 0);
    return client;
}

// What the client has received, by type, once the hub has answered a request that it sends: nothing came after the authentication that it did not get yet.
async function typesAfterRequest(client: Client): Promise<string[]> {
    await requestGameState(client);
    return client.inbox.map(message => message.type);
}

describe("US-019/CA-17, CA-18 and CA-27 - A buzzer that authenticates while a game is in progress is sent game_resumed right after auth_success, then the replay of the question, on the assembled hub", () => {
    it.each([
        ["OPEN", async () => { await startGameOf(MCQ_QUIZ_ID); }, "alice", 0, []],
        ["QUESTION_TITLE", async () => { await send((await startGameOf(MCQ_QUIZ_ID)).admin, { type: "trigger_title" }, "question_title"); }, "alice", 0, ["question_title"]],
        ["QUESTION_OPEN (MCQ)", async () => { await openMcqQuestion((await startGameOf(MCQ_QUIZ_ID)).admin); }, "alice", 0, ["question_title", "question_choices"]],
        ["QUESTION_OPEN (SPEED)", async () => { await openSpeedQuestion((await startGameOf(SPEED_QUIZ_ID)).admin); }, "bob", 0, ["question_open"]],
        ["QUESTION_BUZZED", async () => {
            const { admin, alice } = await startGameOf(SPEED_QUIZ_ID);
            await openSpeedQuestion(admin);
            await send(alice, { type: "buzz" }, "buzz_accepted");
        }, "bob", 0, ["question_open", "buzz_locked"]],
        ["QUESTION_CLOSED", async () => { await correctQuestionOf(await startGameOf(MCQ_QUIZ_ID)); }, "alice", 10, ["question_result"]]
    ])("sends game_resumed with the status, the question index and the score, as the second message, then the replay, once the game is %s", async (status, play, token, score, replay) => {
        await play();

        const buzzer = await reconnect(token);

        expect(buzzer.inbox.slice(0, 2).map(message => message.type)).toEqual(["auth_success", "game_resumed"]);
        expect(buzzer.inbox[1]).toEqual({ type: "game_resumed", question_index: 0, cumulative_score: score, status: status.split(" ")[0], participant_name: token === "alice" ? "Alice" : "Bob" });
        expect(await typesAfterRequest(buzzer)).toEqual(["auth_success", "game_resumed", ...replay, "game_state_sync"]);
    });

    it("sends the question index of the game, which is the second one after the first was corrected and passed", async () => {
        const hall = await startGameOf(MCQ_QUIZ_ID);
        await correctQuestionOf(hall);
        hall.admin.socket.send(JSON.stringify({ type: "trigger_next_question" }));
        await send(hall.admin, { type: "trigger_title" }, "question_title");

        expect((await reconnect("alice")).inbox[1]).toEqual({ type: "game_resumed", question_index: 1, cumulative_score: 10, status: "QUESTION_TITLE", participant_name: "Alice" });
    });
});

// The messages that the client received after its auth_success and game_resumed, up to the answer to a request that it sends: nothing came that it did not get yet.
async function replayOf(client: Client): Promise<Message[]> {
    await requestGameState(client);
    return client.inbox.slice(2, -1);
}

// The first message of that type that the client received.
const firstOf = (client: Client, type: string): Message | undefined => client.inbox.find(message => message.type === type);

describe("US-019/CA-30, CA-33 and CA-36 - A buzzer that reconnects while an MCQ is open is sent the question as it was first sent, the time left and its answer, on the assembled hub", () => {
    it("sends Alice, who answered, the title and the choices she was sent, with the seconds left, then answer_received; Bob, who did not answer, the question alone", async () => {
        const hall = await startGameOf(MCQ_QUIZ_ID);
        await send(hall.admin, { type: "trigger_title" }, "question_title");
        nowMs = T0 + 5_000;
        await send(hall.admin, { type: "trigger_choices" }, "question_choices");
        await send(hall.alice, { type: "answer", value: "B" }, "answer_received");
        nowMs = T0 + 16_500;

        const [alice, bob] = [await reconnect("alice"), await reconnect("bob")];

        const question = [firstOf(hall.alice, "question_title"), { ...firstOf(hall.alice, "question_choices"), remaining_seconds: 19 }];
        expect(question[1]).toMatchObject({ started_at: new Date(T0 + 5_000).toISOString(), time_limit: 30 });
        expect(await replayOf(alice)).toEqual([...question, { type: "answer_received" }]);
        expect(await replayOf(bob)).toEqual(question);
    });
});

describe("US-019/CA-32, CA-33, CA-36 and CA-37 - A buzzer that reconnects while a buzzer holds a SPEED question is sent the question, the time left at the buzz and who holds it, on the assembled hub", () => {
    it("sends Alice, who holds it, buzz_accepted, and Bob and Carl, who has no seat, the buzz_locked that Bob was sent", async () => {
        const { admin, alice: holder, bob: first } = await startGameOf(SPEED_QUIZ_ID);
        await openSpeedQuestion(admin);
        nowMs += 3_000;
        await send(holder, { type: "buzz" }, "buzz_accepted");
        await receive(first, "buzz_locked", 0);
        nowMs += 7_000;

        const [alice, bob, carl] = [await reconnect("alice"), await reconnect("bob"), await reconnect("carl")];

        const open = { ...firstOf(first, "question_open"), remaining_seconds: 12 };
        expect(open).toMatchObject({ type: "question_open", question_type: "SPEED", started_at: new Date(T0 + 1_000).toISOString(), time_limit: 15 });
        expect(await replayOf(alice)).toEqual([open, { type: "buzz_accepted", remaining_seconds: 12 }]);
        expect(await replayOf(bob)).toEqual([open, firstOf(first, "buzz_locked")]);
        expect(await replayOf(carl)).toEqual([open, { type: "buzz_locked", buzzer_username: "quiz_buzzer_01", participant_order: 1, participant_name: "Alice", remaining_seconds: 12 }]);
    });

    it("sends Alice, invalidated, buzz_invalidated then the buzz_locked of Bob, who holds the question now, and the time left counted without the judgement", async () => {
        const { admin, alice: invalidated } = await startGameOf(SPEED_QUIZ_ID);
        await openSpeedQuestion(admin);
        nowMs += 3_000;
        await send(invalidated, { type: "buzz" }, "buzz_accepted");
        nowMs += 4_000;
        await send(admin, { type: "invalidate_answer" }, "buzz_unlocked");
        nowMs += 2_000;
        const bob = await reconnect("bob");
        await send(bob, { type: "buzz" }, "buzz_accepted");

        const alice = await reconnect("alice");

        expect(await replayOf(alice)).toEqual([
            expect.objectContaining({ type: "question_open", remaining_seconds: 10 }), { type: "buzz_invalidated" },
            { type: "buzz_locked", buzzer_username: "quiz_buzzer_02", participant_order: 2, participant_name: "Bob", remaining_seconds: 10 }
        ]);
    });
});

describe("US-019/CA-34, CA-35, CA-37 and CA-39 - A buzzer that reconnects once the question is closed is sent the question_result it was sent, on the assembled hub", () => {
    it("sends Alice, right, and Bob, wrong, the question_result of the MCQ each was sent, again, and Carl, who has no seat, nothing", async () => {
        const hall = await startGameOf(MCQ_QUIZ_ID);
        await correctQuestionOf(hall);
        await Promise.all([receive(hall.alice, "question_result", 0), receive(hall.bob, "question_result", 0)]);

        const [alice, bob, carl] = [await reconnect("alice"), await reconnect("bob"), await reconnect("carl")];

        expect(firstOf(hall.alice, "question_result")).toMatchObject({ correct_answer: "A", player_answer: "A", correct: true, cumulative_score: 10 });
        expect(await replayOf(alice)).toEqual([firstOf(hall.alice, "question_result")]);
        expect(await replayOf(bob)).toEqual([firstOf(hall.bob, "question_result")]);
        expect(await replayOf(carl)).toEqual([]);
    });

    it("sends Bob, the winner after Alice was invalidated, and Alice the question_result of the SPEED question each was sent", async () => {
        const { admin, alice: invalidated, bob: winner } = await startGameOf(SPEED_QUIZ_ID);
        await openSpeedQuestion(admin);
        await send(invalidated, { type: "buzz" }, "buzz_accepted");
        await send(admin, { type: "invalidate_answer" }, "buzz_unlocked");
        await send(winner, { type: "buzz" }, "buzz_accepted");
        await send(admin, { type: "validate_answer" }, "question_result_summary");
        await Promise.all([receive(invalidated, "question_result", 0), receive(winner, "question_result", 0)]);

        const [alice, bob] = [await reconnect("alice"), await reconnect("bob")];

        expect(firstOf(winner, "question_result")).toEqual({ type: "question_result", correct_answer: "Pacifique", correct: true, points_earned: 10, cumulative_score: 10 });
        expect(await replayOf(bob)).toEqual([firstOf(winner, "question_result")]);
        expect(await replayOf(alice)).toEqual([firstOf(invalidated, "question_result")]);
    });
});

// Every client leaves, the hub is stopped and a new one is started on the same database: its pilot remembers nothing. Then the buzzer of the token reconnects.
async function reconnectToRestartedHub(token: string): Promise<Client> {
    clients.forEach(client => client.socket.close());
    await server.stop();
    await startServer();
    return reconnect(token);
}

describe("US-019/CA-38 - A buzzer that reconnects to a hub restarted once the question was closed is sent its question_result, on the assembled hub", () => {
    it("sends Alice the question_result she was sent, read from the database", async () => {
        const hall = await startGameOf(MCQ_QUIZ_ID);
        await correctQuestionOf(hall);
        const sent = await receive(hall.alice, "question_result", 0);

        const alice = await reconnectToRestartedHub("alice");

        expect(alice.inbox[1]).toMatchObject({ type: "game_resumed", status: "QUESTION_CLOSED" });
        expect(await replayOf(alice)).toEqual([sent]);
    });
});

describe("US-019/CA-38 - A buzzer that reconnects to a hub restarted while a question was in play is sent game_resumed alone, on the assembled hub", () => {
    it.each([
        ["QUESTION_TITLE", async (admin: Client) => { await send(admin, { type: "trigger_title" }, "question_title"); }, MCQ_QUIZ_ID],
        ["QUESTION_OPEN (MCQ)", openMcqQuestion, MCQ_QUIZ_ID],
        ["QUESTION_OPEN (SPEED)", openSpeedQuestion, SPEED_QUIZ_ID]
    ])("replays no question once the game is %s and the hub restarted", async (status, play, quizId) => {
        const { admin } = await startGameOf(quizId);
        await play(admin);

        const alice = await reconnectToRestartedHub("alice");

        expect(alice.inbox[1]).toMatchObject({ type: "game_resumed", status: status.split(" ")[0] });
        expect(await replayOf(alice)).toEqual([]);
    });
});

// The types of what the client received after its auth_success, up to the answer to a request that it sends: nothing came after that it did not get yet.
async function typesAfterAuthSuccess(client: Client): Promise<string[]> {
    return (await typesAfterRequest(client)).slice(1, -1);
}

describe("US-019/CA-54 - A buzzer that authenticates once the game is COMPLETED is sent the final ranking, on the assembled hub", () => {
    it("sends game_completed as it was first sent, right after auth_success and without game_resumed, to a buzzer with a seat and to one without", async () => {
        const hall = await startGameOf(MCQ_QUIZ_ID);
        const completed = await playGameToItsEnd(hall);

        const [alice, carl] = [await connect("alice"), await connect("carl")];

        expect(await typesAfterRequest(alice)).toEqual(["auth_success", "game_completed", "game_state_sync"]);
        expect(alice.inbox[1]).toEqual(completed);
        expect(await typesAfterRequest(carl)).toEqual(["auth_success", "game_completed", "game_state_sync"]);
        expect(carl.inbox[1]).toEqual(completed);
    });

    it("sends it again each time the buzzer authenticates again", async () => {
        const hall = await startGameOf(MCQ_QUIZ_ID);
        const completed = await playGameToItsEnd(hall);

        const first = await connect("alice");
        const second = await connect("alice");

        expect(await receive(first, "game_completed", 0)).toEqual(completed);
        expect(await receive(second, "game_completed", 0)).toEqual(completed);
    });

    it("sends it from the database to a buzzer that authenticates to a hub restarted since the game ended", async () => {
        const hall = await startGameOf(MCQ_QUIZ_ID);
        const completed = await playGameToItsEnd(hall);
        clients.forEach(client => client.socket.close());
        await server.stop();
        await startServer();

        const alice = await connect("alice");

        expect(await typesAfterRequest(alice)).toEqual(["auth_success", "game_completed", "game_state_sync"]);
        expect(alice.inbox[1]).toEqual(completed);
    });

    it("sends nothing to the admin", async () => {
        await playGameToItsEnd(await startGameOf(MCQ_QUIZ_ID));

        const admin = await connect("admin");

        expect(await typesAfterRequest(admin)).not.toContain("game_completed");
    });

    it("sends nothing once a new game is created: the last game is no longer over", async () => {
        await playGameToItsEnd(await startGameOf(MCQ_QUIZ_ID));
        nowMs += 1_000;
        await createGame(MCQ_QUIZ_ID, ["Alice", "Bob"]);

        expect(await typesAfterAuthSuccess(await connect("alice"))).toEqual([]);
    });

    it("sends nothing when the last game is IN_ERROR", async () => {
        await playGameToItsEnd(await startGameOf(MCQ_QUIZ_ID));
        nowMs += 1_000;
        await createGameInError();

        expect(await typesAfterAuthSuccess(await connect("alice"))).toEqual([]);
    });
});

describe("US-019/CA-27 and CA-39 - A buzzer that authenticates again and again is sent the replay each time, on the assembled hub", () => {
    it("sends the title to each connection of Alice, the one that replaces another in 4004 included", async () => {
        const { admin } = await startGameOf(MCQ_QUIZ_ID);
        const title = await send(admin, { type: "trigger_title" }, "question_title");

        const replays = [await replayOf(await reconnect("alice")), await replayOf(await reconnect("alice")), await replayOf(await reconnect("alice"))];

        expect(replays).toEqual([[title], [title], [title]]);
    });
});

type Hall = { admin: Client, alice: Client, bob: Client };

const IMAGE_PATH = "/uploads/questions/question-image.jpg";
const AUDIO_PATH = "/uploads/questions/question-audio.wav";

// The files of the image and of the sound of each question of the MCQ quiz, as the upload stores them; null for none.
function storeMediaOfMcqQuestions(image: string | null, audio: string | null): void {
    database.prepare("UPDATE T_QUESTION_QST SET QST_IMAGE_PATH = ?, QST_AUDIO_PATH = ? WHERE QST_ID LIKE ?").run(image, audio, `${MCQ_QUIZ_ID.slice(0, -2)}%`);
}

// The admin announces the media of the question to come; the hub answers it question_media, or an error.
function announceMedia(admin: Client, media: string, answer = "question_media"): Promise<Message> {
    return send(admin, { type: "trigger_media", media }, answer);
}

describe("US-019/CA-41, CA-42 and CA-46 - A buzzer that reconnects while the game is OPEN is sent the last media announced for the question to come, on the assembled hub", () => {
    it("sends Alice, and Carl who has no seat, the question_media of the sound announced after the image, the one the buzzers were sent last, once and right after game_resumed", async () => {
        storeMediaOfMcqQuestions(IMAGE_PATH, AUDIO_PATH);
        const hall = await startGameOf(MCQ_QUIZ_ID);
        await announceMedia(hall.admin, "image");
        const sound = await announceMedia(hall.admin, "sound");
        await vi.waitFor(() => expect(hall.bob.inbox.filter(message => message.type === "question_media")).toHaveLength(2));
        const sentToBob = hall.bob.inbox.filter(message => message.type === "question_media")[1];

        const [alice, carl] = [await reconnect("alice"), await reconnect("carl")];

        expect(sound).toEqual({ type: "question_media", question_index: 0, media: "sound", url: AUDIO_PATH });
        expect(sentToBob).toEqual(sound);
        expect(alice.inbox[1]).toMatchObject({ type: "game_resumed", status: "OPEN" });
        expect(await replayOf(alice)).toEqual([sound]);
        expect(await replayOf(carl)).toEqual([sound]);
    });

    it("sends the image accepted when the sound announced after it is refused, the question having no sound", async () => {
        storeMediaOfMcqQuestions(IMAGE_PATH, null);
        const { admin } = await startGameOf(MCQ_QUIZ_ID);
        const image = await announceMedia(admin, "image");
        await announceMedia(admin, "sound", "error");

        expect(await replayOf(await reconnect("alice"))).toEqual([image]);
    });

    it("sends the media announced while no buzzer was connected", async () => {
        storeMediaOfMcqQuestions(IMAGE_PATH, null);
        const { admin, alice, bob } = await startGameOf(MCQ_QUIZ_ID);
        alice.socket.close();
        bob.socket.close();
        await vi.waitFor(() => expect(admin.inbox.filter(message => message.type === "buzzer_disconnected")).toHaveLength(2));
        const image = await announceMedia(admin, "image");

        expect(await replayOf(await reconnect("alice"))).toEqual([image]);
    });

    it("sends the media to each connection of Alice, the one that replaces another in 4004 included", async () => {
        storeMediaOfMcqQuestions(IMAGE_PATH, null);
        const image = await announceMedia((await startGameOf(MCQ_QUIZ_ID)).admin, "image");

        const replays = [await replayOf(await reconnect("alice")), await replayOf(await reconnect("alice"))];

        expect(replays).toEqual([[image], [image]]);
    });
});

describe("US-019/CA-43 - The media replayed is read again in the question to come, on the assembled hub", () => {
    it("sends the URL of the file stored now when the image was replaced since its announcement", async () => {
        storeMediaOfMcqQuestions(IMAGE_PATH, null);
        await announceMedia((await startGameOf(MCQ_QUIZ_ID)).admin, "image");
        storeMediaOfMcqQuestions("/uploads/questions/question-image.png", null);

        expect(await replayOf(await reconnect("alice"))).toEqual([{ type: "question_media", question_index: 0, media: "image", url: "/uploads/questions/question-image.png" }]);
    });

    it("sends nothing, not even the sound left, when the image announced was deleted since", async () => {
        storeMediaOfMcqQuestions(IMAGE_PATH, AUDIO_PATH);
        await announceMedia((await startGameOf(MCQ_QUIZ_ID)).admin, "image");
        storeMediaOfMcqQuestions(null, AUDIO_PATH);

        expect(await typesAfterRequest(await reconnect("alice"))).toEqual(["auth_success", "game_resumed", "game_state_sync"]);
    });
});

describe("US-019/CA-44, CA-45 and CA-46 - A buzzer that reconnects is sent no media announced for another question, out of OPEN or by another hub, on the assembled hub", () => {
    it.each([
        ["the title of the question is announced", async (hall: Hall) => { await send(hall.admin, { type: "trigger_title" }, "question_title"); }, ["question_title"]],
        ["the question is corrected", correctQuestionOf, ["question_result"]],
        ["the game moved to the next question, which has the same media", async (hall: Hall) => {
            await correctQuestionOf(hall);
            hall.admin.socket.send(JSON.stringify({ type: "trigger_next_question" }));
            await requestGameState(hall.admin);
        }, []]
    ])("replays no question_media once %s", async (_case, play, replay) => {
        storeMediaOfMcqQuestions(IMAGE_PATH, AUDIO_PATH);
        const hall = await startGameOf(MCQ_QUIZ_ID);
        await announceMedia(hall.admin, "image");
        await play(hall);

        expect((await typesAfterRequest(await reconnect("alice"))).slice(2)).toEqual([...replay, "game_state_sync"]);
    });

    it("replays nothing once the hub restarted, its memory empty", async () => {
        storeMediaOfMcqQuestions(IMAGE_PATH, null);
        await announceMedia((await startGameOf(MCQ_QUIZ_ID)).admin, "image");

        const alice = await reconnectToRestartedHub("alice");

        expect(alice.inbox[1]).toMatchObject({ type: "game_resumed", status: "OPEN" });
        expect(await replayOf(alice)).toEqual([]);
    });

    it("replays nothing for a new game OPEN on the same question once the game the media was announced in is deleted", async () => {
        storeMediaOfMcqQuestions(IMAGE_PATH, null);
        await connect("alice");
        const admin = await connect("admin");
        const deleted = await createGame(MCQ_QUIZ_ID, ["Alice", "Bob"]);
        await startGame(deleted);
        await announceMedia(admin, "image");
        expect((await server.inject({ method: "DELETE", url: `/api/v1/games/${deleted}`, headers: ADMIN })).statusCode).toBe(204);
        await startGame(await createGame(MCQ_QUIZ_ID, ["Alice", "Bob"]));

        const alice = await reconnect("alice");

        expect(alice.inbox[1]).toMatchObject({ type: "game_resumed", status: "OPEN", question_index: 0 });
        expect(await replayOf(alice)).toEqual([]);
    });
});

describe("US-019/CA-48 - A buzzer that reconnects while the game is OPEN is sent again neither the jingle nor the system sound played before, on the assembled hub", () => {
    const JINGLE_ID = "019d6cdd-0000-7000-8000-00000000d001";

    it.each([
        ["after the image announced, it is sent that image only", true],
        ["with no media announced, it is sent nothing more than game_resumed", false]
    ])("%s", async (_case, announced) => {
        storeMediaOfMcqQuestions(IMAGE_PATH, null);
        new SqliteSoundRepository(database).insert({ id: JINGLE_ID, name: "Générique", filename: `${JINGLE_ID}.wav`, created_at: "2026-11-30T08:00:00.000Z" });
        const hall = await startGameOf(MCQ_QUIZ_ID);
        const media = announced ? [await announceMedia(hall.admin, "image")] : [];
        await receive(hall.bob, "play_system_sound", 0); // GAME_START, sent by the start of the game: the sounds awaited come after it
        const mark = hall.bob.inbox.length;
        hall.admin.socket.send(JSON.stringify({ type: "play_sound", sound_id: JINGLE_ID }));
        hall.admin.socket.send(JSON.stringify({ type: "trigger_system_sound", sound_id: "SUSPENSE" }));
        const played = [await receive(hall.bob, "play_sound_url", mark), await receive(hall.bob, "play_system_sound", mark)];

        const alice = await reconnect("alice");

        expect(played).toEqual([{ type: "play_sound_url", sound_id: JINGLE_ID, url: `/uploads/sounds/${JINGLE_ID}.wav` }, { type: "play_system_sound", sound_id: "SUSPENSE" }]);
        expect(alice.inbox[1]).toMatchObject({ type: "game_resumed", status: "OPEN" });
        expect(await replayOf(alice)).toEqual(media);
    });
});

describe("US-019/CA-18 and CA-19 - game_resumed holds the score of the buzzer that is sent it and no other, on the assembled hub", () => {
    it("holds the points of Alice for Alice, 0 for Bob who scored none and 0 for Carl who has no seat in the game", async () => {
        await correctQuestionOf(await startGameOf(MCQ_QUIZ_ID));

        const [alice, bob, carl] = [await reconnect("alice"), await reconnect("bob"), await reconnect("carl")];

        expect([alice, bob, carl].map(buzzer => buzzer.inbox[1]?.cumulative_score)).toEqual([10, 0, 0]);
    });

    it("holds 0 for a buzzer whose game has no point scored yet", async () => {
        await startGameOf(SPEED_QUIZ_ID);

        expect((await reconnect("alice")).inbox[1]).toMatchObject({ cumulative_score: 0, status: "OPEN" });
    });
});

describe("US-019/CA-17 - The admin is never sent game_resumed, on the assembled hub", () => {
    it("holds auth_success, its state and the notice of the buzzer that connects, and no game_resumed", async () => {
        await startGameOf(MCQ_QUIZ_ID);
        const admin = await connect("admin");
        await receive(admin, "game_state_sync", 0);

        await reconnect("alice");
        await vi.waitFor(() => expect(admin.inbox.some(message => message.type === "buzzer_connected" && message.username === "quiz_buzzer_01")).toBe(true));

        expect(admin.inbox.slice(0, 2).map(message => message.type)).toEqual(["auth_success", "game_state_sync"]);
        expect(admin.inbox.map(message => message.type)).not.toContain("game_resumed");
    });
});

describe("US-019/CA-16 and CA-20 - A buzzer is sent no game_resumed when no game is in progress, whatever the last game, on the assembled hub; a game COMPLETED is told by game_completed alone (CA-54)", () => {
    it.each([
        ["there is no game", async () => { }],
        ["the game is PENDING", async () => { await createGame(MCQ_QUIZ_ID, ["Alice", "Bob"]); }],
        ["the last game is IN_ERROR", async () => { await createGameInError(); }]
    ])("holds auth_success and the answer to its request, and nothing else, when %s", async (_case, play) => {
        await play();

        const carl = await connect("carl");

        expect(await typesAfterRequest(carl)).toEqual(["auth_success", "game_state_sync"]);
    });
});

describe("US-019/CA-17 - A buzzer that the hub refuses is sent no game_resumed, on the assembled hub", () => {
    it("is closed in 4005 with auth_success and game_resumed never sent when the server is full", async () => {
        await server.stop();
        await startServer(1);
        const alice = await connect("alice");
        await startGame(await createGame(MCQ_QUIZ_ID, ["Alice", "Bob"]));
        const refused = new WebSocket(`wss://localhost:${port}/ws`);
        const received: string[] = [];
        refused.on("message", data => received.push((JSON.parse(rawDataToString(data)) as Message).type));
        const closing = new Promise<number>(resolve => refused.once("close", code => resolve(code)));
        refused.once("open", () => refused.send(JSON.stringify({ type: "auth", token: "bob" })));

        expect(await closing).toBe(4005);
        expect(received).toEqual([]);
        expect(alice.inbox.map(message => message.type)).toEqual(["auth_success", "game_started", "play_system_sound"]);
    });
});

describe("US-010/CA-69 - The start of a game is announced to the buzzers connected, with or without a seat, and to nobody else, on the assembled hub", () => {
    it("sends game_started with the quiz name, its question count, the participant count and the name of its participant, null without a seat, to each buzzer, and nothing after it: the first question is not announced", async () => {
        const alice = await connect("alice");
        const carl = await connect("carl");
        const admin = await connect("admin");

        await startGame(await createGame(MCQ_QUIZ_ID, ["Alice"]));

        const announcement = { type: "game_started", quiz_name: `Quiz ${MCQ_QUIZ_ID.slice(-3)}`, question_count: 2, player_count: 1 };
        expect(await receive(alice, "game_started", 0)).toEqual({ ...announcement, participant_name: "Alice" });
        expect(await receive(carl, "game_started", 0)).toEqual({ ...announcement, participant_name: null });
        expect(await typesAfterRequest(alice)).toEqual(["auth_success", "game_started", "play_system_sound", "game_state_sync"]);
        expect(await typesAfterRequest(carl)).toEqual(["auth_success", "game_started", "play_system_sound", "game_state_sync"]);
        expect(await typesAfterRequest(admin)).not.toContain("game_started");
    });

    it("US-010/CA-37 and US-019/CA-18 names the player as renamed before the start, in game_started and in game_resumed after a reconnection", async () => {
        const alice = await connect("alice");
        const gameId = await createGame(MCQ_QUIZ_ID, ["Alice"]);
        await server.inject({ method: "PATCH", url: `/api/v1/games/${gameId}`, headers: ADMIN, payload: { participants: [{ order: 1, name: "Zoé" }] } });

        await startGame(gameId);

        expect(await receive(alice, "game_started", 0)).toMatchObject({ participant_name: "Zoé" });
        expect((await reconnect("alice")).inbox[1]).toMatchObject({ type: "game_resumed", participant_name: "Zoé" });
    });

    it("US-018/CA-7 plays GAME_START on each buzzer right after game_started, and on nobody else", async () => {
        const alice = await connect("alice");
        const carl = await connect("carl");
        const admin = await connect("admin");

        await startGame(await createGame(MCQ_QUIZ_ID, ["Alice"]));

        const gameStart = { type: "play_system_sound", sound_id: "GAME_START" };
        expect(await receive(alice, "play_system_sound", 0)).toEqual(gameStart);
        expect(await receive(carl, "play_system_sound", 0)).toEqual(gameStart);
        expect(alice.inbox.map(message => message.type)).toEqual(["auth_success", "game_started", "play_system_sound"]);
        expect(await typesAfterRequest(admin)).not.toContain("play_system_sound");
    });

    it("counts the participants of the game, not the buzzers connected, and counts the questions of the quiz it is the game of", async () => {
        const alice = await connect("alice");

        await startGame(await createGame(SPEED_QUIZ_ID, ["Alice", "Bob", "Carl"]));

        expect(await receive(alice, "game_started", 0)).toMatchObject({ quiz_name: `Quiz ${SPEED_QUIZ_ID.slice(-3)}`, question_count: 2, player_count: 3 });
    });

    it("sends nothing and still answers 200 when no buzzer is connected", async () => {
        const admin = await connect("admin");

        await startGame(await createGame(MCQ_QUIZ_ID, ["Alice", "Bob"]));

        expect(await typesAfterRequest(admin)).not.toContain("game_started");
    });

    it("sends nothing when the start is refused: a second start of the game, and the start of a game that does not exist", async () => {
        const alice = await connect("alice");
        const gameId = await createGame(MCQ_QUIZ_ID, ["Alice"]);
        await startGame(gameId);
        const again = await server.inject({ method: "POST", url: `/api/v1/games/${gameId}/start`, headers: ADMIN });
        const unknown = await server.inject({ method: "POST", url: "/api/v1/games/018e4f5a-0000-0000-0000-000000000000/start", headers: ADMIN });

        expect([again.statusCode, unknown.statusCode]).toEqual([422, 404]);
        expect((await typesAfterRequest(alice)).filter(type => type === "game_started")).toHaveLength(1);
    });

    it("does not send it again to a buzzer that reconnects: it is sent game_resumed", async () => {
        await startGameOf(MCQ_QUIZ_ID);

        const alice = await reconnect("alice");

        expect(await typesAfterRequest(alice)).toEqual(["auth_success", "game_resumed", "game_state_sync"]);
    });
});

// US-014 on the same decor: the intermediate ranking the master asks for, between two questions, with real WebSockets (decisions #185 and #186).
const typesOf = (client: Client): string[] => client.inbox.map(message => message.type);
const rankingsOf = (client: Client): Message[] => client.inbox.filter(message => message.type === "intermediate_ranking");

function askRanking(admin: Client): Promise<Message> {
    return send(admin, { type: "trigger_intermediate_ranking" }, "intermediate_ranking");
}

// The admin asks for the ranking and is refused; the clients then ask for their state, so that what the hub sent before it is in their inbox.
async function expectRefusedToTheAdminAlone(hall: { admin: Client, alice: Client, bob: Client }): Promise<void> {
    const refusal = await send(hall.admin, { type: "trigger_intermediate_ranking" }, "error");
    await Promise.all([hall.alice, hall.bob].map(requestGameState));

    expect(refusal).toEqual({ type: "error", code: "INVALID_STATE", message: "This action is not allowed in the current game state." });
    [hall.admin, hall.alice, hall.bob].forEach(client => expect(rankingsOf(client)).toEqual([]));
    [hall.alice, hall.bob].forEach(client => expect(typesOf(client)).not.toContain("error"));
}

describe("US-014/CA-1, CA-3, CA-5 to CA-7, CA-10 to CA-13 - The intermediate ranking asked between two questions, on the assembled hub", () => {
    it("ranks every participant at 0 points and 0 ms, with the username of its buzzer, when no question was played, and leaves the game OPEN", async () => {
        const { admin } = await startGameOf(MCQ_QUIZ_ID);

        const ranking = await askRanking(admin);

        expect(ranking).toEqual({
            type: "intermediate_ranking",
            ranking: [
                { rank: 1, participant_name: "Alice", participant_order: 1, buzzer_username: "quiz_buzzer_01", cumulative_score: 0, total_time_ms: 0 },
                { rank: 1, participant_name: "Bob", participant_order: 2, buzzer_username: "quiz_buzzer_02", cumulative_score: 0, total_time_ms: 0 }
            ]
        });
        expect(await requestGameState(admin)).toMatchObject({ status: "OPEN", question_index: 0 });
    });

    it("sends the same ranking, scores read from the database, to the admin, to the buzzers of the participants and to a buzzer with no participant, and leaves the game QUESTION_CLOSED", async () => {
        const hall = await startGameOf(MCQ_QUIZ_ID);
        const carl = await connect("carl");
        await correctQuestionOf(hall);

        const ranking = await askRanking(hall.admin);

        expect(ranking.ranking).toEqual([
            { rank: 1, participant_name: "Alice", participant_order: 1, buzzer_username: "quiz_buzzer_01", cumulative_score: 10, total_time_ms: expect.any(Number) as number },
            { rank: 2, participant_name: "Bob", participant_order: 2, buzzer_username: "quiz_buzzer_02", cumulative_score: 0, total_time_ms: expect.any(Number) as number }
        ]);
        await Promise.all([hall.alice, hall.bob, carl].map(requestGameState));
        [hall.alice, hall.bob, carl].forEach(client => expect(rankingsOf(client)).toEqual([ranking]));
        expect(await requestGameState(hall.admin)).toMatchObject({ status: "QUESTION_CLOSED", question_index: 0 });
    });

    it("holds null for a participant with no buzzer, and no username for a buzzer with no participant", async () => {
        await connect("alice");
        const carl = await connect("carl");
        const admin = await connect("admin");
        await startGame(await createGame(MCQ_QUIZ_ID, ["Alice", "Bob"]));
        await requestGameState(carl);

        const ranking = await askRanking(admin);

        expect(ranking.ranking).toEqual([
            expect.objectContaining({ participant_name: "Alice", buzzer_username: "quiz_buzzer_01" }),
            expect.objectContaining({ participant_name: "Bob", buzzer_username: "quiz_buzzer_03" })
        ]);
    });

    it("keeps the username of the buzzer of a participant whose buzzer is disconnected, and replays it to a buzzer that connects afterwards (US-019 CA-50)", async () => {
        const { admin, alice, bob } = await startGameOf(MCQ_QUIZ_ID);
        const left = receive(admin, "buzzer_disconnected", admin.inbox.length);
        bob.socket.close();
        await left;

        const ranking = await askRanking(admin);
        const returned = await connect("bob");
        await requestGameState(returned);

        expect(ranking.ranking).toEqual([
            expect.objectContaining({ participant_name: "Alice", buzzer_username: "quiz_buzzer_01" }),
            expect.objectContaining({ participant_name: "Bob", buzzer_username: "quiz_buzzer_02" })
        ]);
        expect(rankingsOf(alice)).toEqual([ranking]);
        expect(rankingsOf(bob)).toEqual([]);
        expect(rankingsOf(returned)).toEqual([ranking]);
    });

    it("is received by a buzzer that reconnected, with the username it authenticated with", async () => {
        const { admin, bob } = await startGameOf(MCQ_QUIZ_ID);
        const left = receive(admin, "buzzer_disconnected", admin.inbox.length);
        bob.socket.close();
        await left;
        const returned = await connect("bob");
        await requestGameState(returned);

        await askRanking(admin);

        await requestGameState(returned);
        expect(rankingsOf(returned)).toEqual([expect.objectContaining({ ranking: expect.arrayContaining([expect.objectContaining({ buzzer_username: "quiz_buzzer_02" })]) as unknown })]);
    });

    it("can be asked again, with the same ranking, and the master goes on with the next question", async () => {
        const hall = await startGameOf(MCQ_QUIZ_ID);
        await correctQuestionOf(hall);

        const first = await askRanking(hall.admin);
        const second = await send(hall.admin, { type: "trigger_intermediate_ranking" }, "intermediate_ranking");
        hall.admin.socket.send(JSON.stringify({ type: "trigger_next_question" }));

        expect(second).toEqual(first);
        expect(await requestGameState(hall.admin)).toMatchObject({ status: "OPEN", question_index: 1 });
    });
});

describe("US-014/CA-2 and CA-4 - The intermediate ranking asked while a question is in progress, or out of a game, on the assembled hub", () => {
    it("is refused with INVALID_STATE to the admin alone, nothing is broadcast and the game stays QUESTION_TITLE", async () => {
        const hall = await startGameOf(MCQ_QUIZ_ID);
        await send(hall.admin, { type: "trigger_title" }, "question_title");

        await expectRefusedToTheAdminAlone(hall);

        expect(await requestGameState(hall.admin)).toMatchObject({ status: "QUESTION_TITLE" });
    });

    it("is refused the same while the question is QUESTION_OPEN, and the buzzers can still answer it", async () => {
        const hall = await startGameOf(MCQ_QUIZ_ID);
        await openMcqQuestion(hall.admin);

        await expectRefusedToTheAdminAlone(hall);

        expect(await requestGameState(hall.admin)).toMatchObject({ status: "QUESTION_OPEN" });
        await send(hall.alice, { type: "answer", value: "A" }, "answer_received");
    });

    it("is refused while a buzzer holds a SPEED question, which it does not interrupt: the master can still validate the answer", async () => {
        const hall = await startGameOf(SPEED_QUIZ_ID);
        await openSpeedQuestion(hall.admin);
        await send(hall.alice, { type: "buzz" }, "buzz_accepted");

        await expectRefusedToTheAdminAlone(hall);

        expect(await requestGameState(hall.admin)).toMatchObject({ status: "QUESTION_BUZZED" });
        await send(hall.admin, { type: "validate_answer" }, "question_result_summary");
    });

    it("is refused when the game is PENDING", async () => {
        const alice = await connect("alice");
        const bob = await connect("bob");
        const admin = await connect("admin");
        await createGame(MCQ_QUIZ_ID, ["Alice", "Bob"]);

        await expectRefusedToTheAdminAlone({ admin, alice, bob });

        expect(await requestGameState(admin)).not.toHaveProperty("status");
    });

    it("is refused when no game exists", async () => {
        const alice = await connect("alice");
        const bob = await connect("bob");
        const admin = await connect("admin");

        await expectRefusedToTheAdminAlone({ admin, alice, bob });
    });

    it("is refused when the game is COMPLETED", async () => {
        const hall = await startGameOf(MCQ_QUIZ_ID);
        await correctQuestionOf(hall);
        hall.admin.socket.send(JSON.stringify({ type: "trigger_next_question" }));
        await correctQuestionOf(hall);
        await send(hall.admin, { type: "trigger_next_question" }, "game_completed");

        await expectRefusedToTheAdminAlone(hall);

        expect(await requestGameState(hall.admin)).toMatchObject({ status: "COMPLETED" });
    });

    it("is refused when the game is IN_ERROR", async () => {
        const alice = await connect("alice");
        const bob = await connect("bob");
        const admin = await connect("admin");
        await createGameInError();

        await expectRefusedToTheAdminAlone({ admin, alice, bob });
    });
});

describe("US-014/CA-17 - The intermediate ranking asked by a buzzer, on the assembled hub", () => {
    it("is ignored: nothing is broadcast and the game does not move", async () => {
        const hall = await startGameOf(MCQ_QUIZ_ID);

        hall.alice.socket.send(JSON.stringify({ type: "trigger_intermediate_ranking" }));
        await Promise.all([hall.alice, hall.bob, hall.admin].map(requestGameState));

        [hall.alice, hall.bob, hall.admin].forEach(client => expect(rankingsOf(client)).toEqual([]));
        expect(await requestGameState(hall.admin)).toMatchObject({ status: "OPEN" });
    });
});
