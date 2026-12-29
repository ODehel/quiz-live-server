import { Scheduler } from "../common/scheduler.interface";
import { questionIdOf } from "../questions/question-id";
import { SqliteQuestionRepository } from "../questions/sqlite-question-repository";
import { QuizServer } from "../quiz-server";
import { quizIdOf } from "../quizzes/quiz-id";
import { SqliteQuizRepository } from "../quizzes/sqlite-quiz-repository";
import { buildHub, connectClient, stopHub, HubClient } from "../test-support/assembled-hub";
import { startOnFreePort } from "../test-support/hub-on-free-port";
import { SqliteThemeRepository } from "../themes/sqlite-theme-repository";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "../websocket/connection-registry";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// US-011/CA-35, CA-36 and US-012/CA-29, CA-30 on the assembled hub: a write that SQLite refuses is tried three times, then the game is IN_ERROR in the base and the admin is told.
// The base refuses by a trigger, so that the real repositories fail the way SQLite makes them fail; the clock, the scheduler and the pause are the parts that are simulated.
const THEME_ID = "019d6cdd-0000-7000-8000-0000000000a1";
const QUIZ_ID = "019d6cdd-0000-7000-8000-000000000a01";
const REFUSE_ANSWERS = "CREATE TRIGGER refuse_answers BEFORE INSERT ON T_GAME_ANSWER_GAA BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END";
const ADMIN = { authorization: "Bearer admin" };
const ROLES: Record<string, UserRole> = { admin: UserRole.ADMIN, alice: UserRole.PLAYER };

let database: Database.Database;
let server: QuizServer;
let clients: HubClient[];
let port: number;
let pauses: number[];
let timers: Array<{ delayMs: number, cancelled: boolean }>;

function insertQuiz(type: "MCQ" | "SPEED"): void {
    new SqliteThemeRepository(database).insert({ id: THEME_ID, name: "Géographie", created_at: "2026-12-23T08:00:00.000Z", last_updated_at: null });
    const questionId = questionIdOf("019d6cdd-0000-7000-8000-000000000a10");
    new SqliteQuestionRepository(database).insert({
        id: questionId, type, theme_id: THEME_ID, title: "Capitale de la France ?", choices: type === "MCQ" ? ["Paris", "Lyon", "Marseille", "Toulouse"] : [],
        correct_answer: type === "MCQ" ? "Paris" : "Paris", level: 1, time_limit: 45, points: 10, image_path: null, audio_path: null, created_at: "2026-12-23T08:00:00.000Z", last_updated_at: null
    });
    new SqliteQuizRepository(database).insert({ id: quizIdOf(QUIZ_ID), name: "Quiz", question_ids: [questionId], created_at: "2026-12-23T08:00:00.000Z", last_updated_at: null });
}

function buildServer(free: number): QuizServer {
    let ticks = 0;
    let generated = 0;
    const clock = { now: () => new Date(Date.UTC(2026, 11, 23, 22, 0, 0, ticks++)) };
    const scheduler: Scheduler = {
        schedule: (_callback, delayMs) => {
            const timer = { delayMs, cancelled: false };
            timers.push(timer);
            return { cancel: () => { timer.cancelled = true; } };
        }
    };
    return buildHub({
        database, port: free, registry: new ConnectionRegistry(clock), clock, scheduler, roles: ROLES, buzzerUsernames: { usernameOf: sub => Promise.resolve(sub) },
        uuids: { generate: () => `019d9a00-0000-7000-8000-${String(++generated).padStart(12, "0")}` },
        participantResolver: { resolve: (sub: string) => Promise.resolve({ id: sub, username: sub, role: ROLES[sub] ?? UserRole.PLAYER }) },
        pause: { for: delayMs => { pauses.push(delayMs); } }
    });
}

async function startGame(): Promise<void> {
    const created = await server.inject({ method: "POST", url: "/api/v1/games", headers: ADMIN, payload: { quiz_id: QUIZ_ID, participants: ["Alice"] } });
    await server.inject({ method: "POST", url: `/api/v1/games/${created.json<{ id: string }>().id}/start`, headers: ADMIN });
}

// Writes that SQLite refuses from now on, whatever they write: the rows of the answers saved, or the status asked for.
function refuseWrites(statement: string): void {
    database.exec(statement);
}

async function resultsOfGame(): Promise<{ statusCode: number, results: unknown }> {
    const { id } = database.prepare("SELECT GAM_ID AS id FROM T_GAME_GAM").get() as { id: string };
    const response = await server.inject({ method: "GET", url: `/api/v1/games/${id}/results`, headers: ADMIN });
    return { statusCode: response.statusCode, results: response.json() };
}

function statusOfGame(): string {
    return (database.prepare("SELECT GAM_STATUS AS status FROM T_GAME_GAM").get() as { status: string }).status;
}

// The only player answers, so that the correction is not refused for answers pending.
async function aliceAnswers(admin: HubClient, alice: HubClient): Promise<void> {
    alice.socket.send(JSON.stringify({ type: "answer", value: "A" }));
    await vi.waitFor(() => expect(admin.inbox.some(message => message.type === "all_answered")).toBe(true));
}

// An MCQ whose only player answered, in a base that refuses the answers saved: the admin is about to ask for the correction.
async function mcqReadyToBeCorrected(): Promise<{ admin: HubClient, alice: HubClient }> {
    insertQuiz("MCQ");
    const admin = await connectClient(port, clients, "admin");
    const alice = await connectClient(port, clients, "alice");
    await startGame();
    await typesAfter(admin, { type: "trigger_title" });
    await typesAfter(admin, { type: "trigger_choices" });
    await aliceAnswers(admin, alice);
    refuseWrites(REFUSE_ANSWERS);
    return { admin, alice };
}

// Sends the message, then asks for the state: what the client received up to the state is what the message made the hub send it.
async function typesAfter(client: HubClient, message: object): Promise<string[]> {
    const mark = client.inbox.length;
    const answered = new Promise<void>(resolve => client.socket.on("message", () => { if (client.inbox.slice(mark).some(received => received.type === "game_state_sync")) { resolve(); } }));
    client.socket.send(JSON.stringify(message));
    client.socket.send(JSON.stringify({ type: "request_game_state" }));
    await answered;
    return client.inbox.slice(mark).map(received => received.type).sort();
}

beforeEach(async () => {
    vi.spyOn(console, "log").mockImplementation(() => { });
    database = new Database(":memory:");
    new SqliteQuizRepository(database);
    new SqliteQuestionRepository(database);
    pauses = [];
    timers = [];
    clients = [];
    ({ server, port } = await startOnFreePort(buildServer));
});

afterEach(async () => {
    await stopHub(clients, server, database);
    vi.restoreAllMocks();
});

describe("A write that SQLite refuses puts the game in IN_ERROR after three attempts", () => {
    it("US-011/CA-35 and CA-36 tries the correction three times, waits 100 ms then 200 ms, then puts the MCQ in IN_ERROR, tells the admin alone and keeps its socket open", async () => {
        const { admin, alice } = await mcqReadyToBeCorrected();
        const aliceMark = alice.inbox.length;

        const received = await typesAfter(admin, { type: "trigger_correction" });

        expect(received).toEqual(["error", "game_state_sync"]);
        expect(admin.inbox.filter(message => message.type === "error").map(message => message.code)).toEqual(["INTERNAL_ERROR"]);
        expect(pauses).toEqual([100, 200]);
        expect(statusOfGame()).toBe("IN_ERROR");
        expect(admin.socket.readyState).toBe(admin.socket.OPEN);
        expect(alice.inbox.slice(aliceMark)).toEqual([]);
        expect(timers.filter(timer => timer.delayMs === 45_000).every(timer => timer.cancelled)).toBe(true);
    });

    it("US-012/CA-29 and CA-30 puts the SPEED question in IN_ERROR when the write of the buzz is refused, and tells the admin and not the buzzer that buzzed", async () => {
        insertQuiz("SPEED");
        const admin = await connectClient(port, clients, "admin");
        const alice = await connectClient(port, clients, "alice");
        await startGame();
        await typesAfter(admin, { type: "trigger_title" });
        refuseWrites("CREATE TRIGGER refuse_buzz BEFORE UPDATE ON T_GAME_GAM WHEN NEW.GAM_STATUS = 'QUESTION_BUZZED' BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END");
        const aliceMark = alice.inbox.length;

        alice.socket.send(JSON.stringify({ type: "buzz" }));
        await vi.waitFor(() => expect(statusOfGame()).toBe("IN_ERROR"));

        expect(pauses).toEqual([100, 200]);
        expect(admin.inbox.filter(message => message.type === "error").map(message => message.code)).toEqual(["INTERNAL_ERROR"]);
        expect(alice.inbox.slice(aliceMark).map(message => message.type).filter(type => type !== "game_state_sync")).toEqual([]);
        expect(alice.socket.readyState).toBe(alice.socket.OPEN);
    });

    it("US-011/CA-36 closes the socket of the admin in 1011, and leaves the game as it was, when the write of IN_ERROR is refused as well", async () => {
        const { admin } = await mcqReadyToBeCorrected();
        refuseWrites("CREATE TRIGGER refuse_in_error BEFORE UPDATE ON T_GAME_GAM WHEN NEW.GAM_STATUS = 'IN_ERROR' BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END");
        const closing = new Promise<number>(resolve => admin.socket.on("close", code => resolve(code)));

        admin.socket.send(JSON.stringify({ type: "trigger_correction" }));

        await expect(closing).resolves.toBe(1011);
        expect(statusOfGame()).toBe("QUESTION_OPEN");
        expect(admin.inbox.filter(message => message.type === "error")).toEqual([]);
    });

    it("US-019/CA-15 leaves the game IN_ERROR for the state that the admin asks for afterwards", async () => {
        const { admin } = await mcqReadyToBeCorrected();
        await typesAfter(admin, { type: "trigger_correction" });

        await typesAfter(admin, { type: "request_game_state" });

        expect(admin.inbox.filter(message => message.type === "game_state_sync").at(-1)).toMatchObject({ status: "IN_ERROR" });
    });
});

describe("US-013 - The results of a game that a refused write put in IN_ERROR are read, on the assembled hub", () => {
    it("CA-20 answers every participant at score 0 and no question when the error came before any question was saved", async () => {
        const { admin } = await mcqReadyToBeCorrected();
        await typesAfter(admin, { type: "trigger_correction" });

        expect(await resultsOfGame()).toMatchObject({ statusCode: 200, results: { status: "IN_ERROR", ranking: [{ rank: 1, order: 1, name: "Alice", score: 0, total_time_ms: 0 }], questions: [] } });
    });

    it("CA-17 to CA-19 answers the scores and the answers of the question corrected when the write that follows is the one refused", async () => {
        const { admin } = await mcqReadyToBeCorrected();
        database.exec("DROP TRIGGER refuse_answers");
        await typesAfter(admin, { type: "trigger_correction" });
        refuseWrites("CREATE TRIGGER refuse_completed BEFORE UPDATE ON T_GAME_GAM WHEN NEW.GAM_STATUS = 'COMPLETED' BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END");
        await typesAfter(admin, { type: "trigger_next_question" });

        expect(await resultsOfGame()).toMatchObject({
            statusCode: 200, results: {
                status: "IN_ERROR", ranking: [{ rank: 1, order: 1, name: "Alice", score: 10 }],
                questions: [{ question_id: "019d6cdd-0000-7000-8000-000000000a10", answers: [{ participant_order: 1, answer: "A", points_earned: 10, cumulative_score: 10 }] }]
            }
        });
    });
});
