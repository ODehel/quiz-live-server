import { INTERNAL_ERROR_BODY } from "../test-support/internal-error-body";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { unusedQuestionUsage } from "../test-support/question-usage-stub";
import Database from "better-sqlite3";
import { QuizServer } from "../quiz-server";
import { routesProtectedBy } from "../test-support/routes-protected-by";
import { rateLimitedTo, serverConfiguration } from "../test-support/server-configuration";
import { QuizRouteConfiguration } from "./quiz-route-configuration.interface";
import { TokenValidator } from "../authentication/token-validator.interface";
import { TokenDecoder } from "../authentication/token-decoder.interface";
import authenticationMiddleware from "../authentication/authentication-middleware";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { UserRole } from "../users/user-role";
import { SqliteThemeRepository } from "../themes/sqlite-theme-repository";
import { SqliteQuestionRepository } from "../questions/sqlite-question-repository";
import { DefaultQuestionService } from "../questions/default-question-service";
import { ThemeRepositoryExistenceChecker } from "../questions/theme-repository-existence-checker";
import { SqliteTransaction } from "../infrastructure/sqlite-transaction";
import { Uuidv7Generator } from "../infrastructure/uuidv7-generator";
import { SqliteQuizRepository } from "./sqlite-quiz-repository";
import { SqliteGameRepository } from "../games/sqlite-game-repository";
import { QuestionRepositoryExistenceChecker } from "./question-repository-existence-checker";
import { DefaultQuizService } from "./default-quiz-service";
import { gameIdOf } from "../games/game-id";
import { quizIdOf } from "./quiz-id";

// The quiz routes on the whole hub (real service, real repositories on an in-memory database), asked as an administrator would.
const THEME_ID = "019d6c17-1c08-7161-9358-fe4a116fa388";
const QUIZ_ID = "019d6cdd-30db-7437-ac57-5826c0695222";
const ADMIN = { authorization: "Bearer admin", "content-type": "application/json" };

let database: Database.Database;
let questionIds: string[];
let spareQuestionIds: string[];
let now: string;
let nextQuizId: string;
let server: QuizServer;
let tokenValidator: TokenValidator;
let tokenDecoder: TokenDecoder;

function buildServer(maxRequestsPerMinute: number): QuizServer {
    const questionRepository = new SqliteQuestionRepository(database);
    const protection = { tokenValidator, tokenDecoder, middleware: authenticationMiddleware };
    const quizRouteConfiguration: QuizRouteConfiguration = {
        ...protection,
        uuidValidator: new UuidFormatValidator(),
        quizService: new DefaultQuizService({ now: () => new Date(now) }, { generate: () => nextQuizId }, new SqliteQuizRepository(database),
            new QuestionRepositoryExistenceChecker(questionRepository), new UuidFormatValidator(), new SqliteGameRepository(database), new SqliteTransaction(database))
    };
    return new QuizServer({ ...routesProtectedBy(protection), server: serverConfiguration({ rateLimitMiddleware: rateLimitedTo(maxRequestsPerMinute) }), quiz: quizRouteConfiguration });
}

beforeEach(async () => {
    now = "2026-11-28T10:00:00Z";
    nextQuizId = QUIZ_ID;
    vi.spyOn(console, "log").mockImplementation(() => { });
    database = new Database(":memory:");
    const themeRepository = new SqliteThemeRepository(database);
    themeRepository.insert({ id: THEME_ID, name: "Géographie", created_at: "2026-11-28T09:00:00.000Z", last_updated_at: null });
    const questionService = new DefaultQuestionService({ now: () => new Date() }, new Uuidv7Generator(), new SqliteQuestionRepository(database),
        new ThemeRepositoryExistenceChecker(themeRepository), new UuidFormatValidator(), unusedQuestionUsage(), { removeMediaOf: vi.fn().mockResolvedValue(undefined) });
    const createSpeedQuestions = (first: number, count: number) => Array.from({ length: count }, (_, index) => questionService.createQuestion({
        type: "SPEED", theme_id: THEME_ID, title: `Quelle est la capitale numéro ${first + index}`, correct_answer: "Paris", level: 1, time_limit: 30, points: 10
    }).id);
    questionIds = createSpeedQuestions(0, 10);
    spareQuestionIds = createSpeedQuestions(10, 2);
    tokenValidator = { validateToken: vi.fn((token: string) => token !== "invalid"), inspectToken: vi.fn() };
    tokenDecoder = { decode: vi.fn((token: string) => ({ role: token === "admin" ? UserRole.ADMIN : UserRole.PLAYER })) };
    server = buildServer(1000);
    await server.start();
});

afterEach(async () => {
    await server.stop();
    database.close();
    vi.restoreAllMocks();
});

function createQuiz(name: string, ids: string[]) {
    return server.inject({ method: "POST", url: "/api/v1/quizzes", headers: ADMIN, payload: JSON.stringify({ name, question_ids: ids }) });
}

describe("US-008/CA-1, CA-9, CA-10 and CA-11 - A quiz is created from its ordered questions on the assembled server", () => {
    it("answers 201 with the quiz, then keeps the questions in the order of the request", async () => {
        const reversed = [...questionIds].reverse();

        const response = await createQuiz("Culture générale", reversed);

        expect(response.statusCode).toBe(201);
        expect(response.json()).toEqual({ id: QUIZ_ID, name: "Culture générale", question_count: 10, created_at: "2026-11-28T10:00:00.000Z", last_updated_at: null });
        expect(database.prepare("SELECT QQN_QUESTION_ID FROM T_QUIZ_QUESTION_QQN WHERE QQN_QUIZ_ID = ? ORDER BY QQN_ORDER").pluck().all(QUIZ_ID)).toEqual(reversed);
    });
});

describe("US-008/CA-4 - A quiz name already taken is refused on the assembled server", () => {
    it("answers 409 QUIZ_ALREADY_EXISTS to the same name written in another case, and keeps a single quiz", async () => {
        await createQuiz("Culture générale", questionIds);
        nextQuizId = "019d6cdd-30db-7437-ac57-5826c0695333";

        const response = await createQuiz("CULTURE générale", questionIds);

        expect(response.statusCode).toBe(409);
        expect(response.json()).toEqual({ status: 409, error: "QUIZ_ALREADY_EXISTS", message: "A quiz with this name already exists." });
        expect(database.prepare("SELECT COUNT(*) FROM T_QUIZ_QUZ").pluck().get()).toBe(1);
    });
});

describe("US-008/CA-7 and CA-8 - The questions of a quiz are judged by the form of their ids and by their existence on the assembled server", () => {
    it("answers 404 QUESTION_NOT_FOUND to a well formed id that is not the id of a question, the id of the example of the CDC included", async () => {
        const unknown = "018e4f5a-0000-0000-0000-000000000000";

        const response = await createQuiz("Culture générale", [unknown, ...questionIds.slice(1)]);

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({ status: 404, error: "QUESTION_NOT_FOUND", message: `Question not found: ${unknown}.` });
        expect(database.prepare("SELECT COUNT(*) FROM T_QUIZ_QUZ").pluck().get()).toBe(0);
    });
    it("answers 400 INVALID_UUID to an id that is not well formed", async () => {
        const response = await createQuiz("Culture générale", ["pas-un-uuid", ...questionIds.slice(1)]);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." });
    });
});

const OTHER_QUIZ_ID = "019d6cdd-30db-7437-ac57-5826c0695333";

async function createQuizAt(id: string, date: string, name: string, ids: string[] = questionIds) {
    nextQuizId = id;
    now = date;
    return createQuiz(name, ids);
}

function readQuizzes(query = "") {
    return server.inject({ method: "GET", url: `/api/v1/quizzes${query}`, headers: ADMIN });
}

describe("US-008/CA-15, CA-17 and CA-19 - The quizzes are listed from the newest with the summary of their questions on the assembled server", () => {
    it("answers 200 with the page of quizzes, the newest first, each with the count of its questions by level and type", async () => {
        await createQuizAt(QUIZ_ID, "2026-11-28T10:00:00Z", "Culture générale");
        await createQuizAt(OTHER_QUIZ_ID, "2026-11-28T11:00:00Z", "Histoire de France");

        const response = await readQuizzes();

        const noQuestion = { MCQ: 0, SPEED: 0 };
        const summary = { total: 10, by_level: { "1": { MCQ: 0, SPEED: 10 }, "2": noQuestion, "3": noQuestion, "4": noQuestion, "5": noQuestion } };
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({
            data: [
                { id: OTHER_QUIZ_ID, name: "Histoire de France", created_at: "2026-11-28T11:00:00.000Z", last_updated_at: null, question_summary: summary },
                { id: QUIZ_ID, name: "Culture générale", created_at: "2026-11-28T10:00:00.000Z", last_updated_at: null, question_summary: summary }
            ],
            page: 1, limit: 20, total: 2, total_pages: 1
        });
    });
});

describe("US-008/CA-16 and CA-23 - An empty list, and a page past the last one, are answered with the metadata on the assembled server", () => {
    it("answers 200 with no quiz and no page when there is no quiz", async () => {
        const response = await readQuizzes();

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ data: [], page: 1, limit: 20, total: 0, total_pages: 0 });
    });
    it("answers 200 with no quiz, and the real total, to a page past the last one", async () => {
        await createQuizAt(QUIZ_ID, "2026-11-28T10:00:00Z", "Culture générale");

        const response = await readQuizzes("?page=3&limit=5");

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ data: [], page: 3, limit: 5, total: 1, total_pages: 1 });
    });
});

describe("US-008/CA-18, CA-21 and CA-22 - The list is filtered by name and its pagination is checked on the assembled server", () => {
    it("keeps the quizzes whose name contains the text, whatever the case of its ASCII letters, and counts only those", async () => {
        await createQuizAt(QUIZ_ID, "2026-11-28T10:00:00Z", "Culture générale");
        await createQuizAt(OTHER_QUIZ_ID, "2026-11-28T11:00:00Z", "Histoire de France");

        const response = await readQuizzes("?name=CULTURE");

        expect(response.json()).toMatchObject({ data: [{ id: QUIZ_ID }], total: 1, total_pages: 1 });
    });
    it.each(["limit=200", "limit=0", "page=0", "page=A"])("answers 400 INVALID_PAGINATION to ?%s", async (query) => {
        const response = await readQuizzes(`?${query}`);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: "INVALID_PAGINATION", message: "Invalid pagination parameters." });
    });
});

describe("US-008/CA-24, CA-25 and CA-26 - A quiz is read with its ordered questions on the assembled server", () => {
    it("answers 200 with the quiz and the ids of its questions in the order of its creation, not in the order of their ids", async () => {
        const reversed = [...questionIds].reverse();
        await createQuizAt(QUIZ_ID, "2026-11-28T10:00:00Z", "Culture générale", reversed);

        const response = await server.inject({ method: "GET", url: `/api/v1/quizzes/${QUIZ_ID}`, headers: ADMIN });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ id: QUIZ_ID, name: "Culture générale", question_ids: reversed, created_at: "2026-11-28T10:00:00.000Z", last_updated_at: null });
    });
    it("answers 404 NOT_FOUND to the id of no quiz", async () => {
        const response = await server.inject({ method: "GET", url: `/api/v1/quizzes/${QUIZ_ID}`, headers: ADMIN });

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({ status: 404, error: "NOT_FOUND", message: "The requested quiz was not found." });
    });
    it.each(["pas-un-uuid", "019d6cdd-30db-7437-ac57-5826c069522"])("answers 400 INVALID_UUID to the id %s, which is not well formed", async (id) => {
        const response = await server.inject({ method: "GET", url: `/api/v1/quizzes/${id}`, headers: ADMIN });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." });
    });
    it("answers 400 INVALID_UUID to the empty id of /api/v1/quizzes/, which is not the list", async () => {
        const response = await server.inject({ method: "GET", url: "/api/v1/quizzes/", headers: ADMIN });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({ error: "INVALID_UUID" });
    });
});

describe("US-008/CA-45, CA-46 and CA-48 - The quiz resource is protected and names its methods on the assembled server", () => {
    it("answers 401 without a valid token and 403 to a token that is not an administrator's", async () => {
        const withoutToken = await server.inject({ method: "POST", url: "/api/v1/quizzes", headers: { "content-type": "application/json" }, payload: "{}" });
        const player = await server.inject({ method: "POST", url: "/api/v1/quizzes", headers: { authorization: "Bearer player", "content-type": "application/json" }, payload: "{}" });

        expect([withoutToken.statusCode, player.statusCode]).toEqual([401, 403]);
    });
    it.each(["/api/v1/quizzes", `/api/v1/quizzes/${QUIZ_ID}`])("answers 401 to a GET on %s without a valid token and 403 to a token that is not an administrator's", async (url) => {
        const withoutToken = await server.inject({ method: "GET", url });
        const invalid = await server.inject({ method: "GET", url, headers: { authorization: "Bearer invalid" } });
        const player = await server.inject({ method: "GET", url, headers: { authorization: "Bearer player" } });

        expect([withoutToken.statusCode, invalid.statusCode, player.statusCode]).toEqual([401, 401, 403]);
    });
    it.each(["POST", "PATCH"] as const)("answers 405 METHOD_NOT_ALLOWED with Allow GET, PUT, DELETE to an administrator's %s on a quiz, the methods served on it", async (method) => {
        const response = await server.inject({ method, url: `/api/v1/quizzes/${QUIZ_ID}`, headers: { authorization: "Bearer admin" } });

        expect(response.statusCode).toBe(405);
        expect(response.headers["allow"]).toBe("GET, PUT, DELETE");
        expect(response.json()).toEqual({ status: 405, error: "METHOD_NOT_ALLOWED", message: `HTTP method ${method} is not allowed on this resource.` });
    });
    it.each(["PUT", "PATCH", "DELETE"] as const)("answers 405 METHOD_NOT_ALLOWED with the methods the resource supports to an administrator's %s", async (method) => {
        const response = await server.inject({ method, url: "/api/v1/quizzes", headers: { authorization: "Bearer admin" } });

        expect(response.statusCode).toBe(405);
        expect(response.headers["allow"]).toBe("GET, POST");
        expect(response.json()).toEqual({ status: 405, error: "METHOD_NOT_ALLOWED", message: `HTTP method ${method} is not allowed on this resource.` });
    });
});

describe("US-008/CA-47 - The creation of a quiz is counted by the rate limit on the assembled server", () => {
    it("answers 429 RATE_LIMIT_EXCEEDED with Retry-After 60 to the request that passes the limit", async () => {
        await server.stop();
        server = buildServer(3);
        await server.start();

        const answered = [await createQuiz("Culture générale", []), await createQuiz("Culture générale", []), await createQuiz("Culture générale", [])];
        const refused = await createQuiz("Culture générale", questionIds);

        expect(answered.map(response => response.statusCode)).toEqual([400, 400, 400]);
        expect(refused.statusCode).toBe(429);
        expect(refused.headers["retry-after"]).toBe("60");
        expect(refused.json()).toEqual({ status: 429, error: "RATE_LIMIT_EXCEEDED", message: "Too many requests. Please retry in 60 seconds." });
    });
    it("counts the reading of the quizzes too: answers 429 to the GET that passes the limit", async () => {
        await server.stop();
        server = buildServer(3);
        await server.start();

        const answered = [await readQuizzes(), await readQuizzes(), await readQuizzes()];
        const refused = await readQuizzes();

        expect(answered.map(response => response.statusCode)).toEqual([200, 200, 200]);
        expect(refused.statusCode).toBe(429);
        expect(refused.headers["retry-after"]).toBe("60");
    });
});

function updateQuiz(id: string, body: Record<string, unknown>, headers: Record<string, string> = ADMIN) {
    return server.inject({ method: "PUT", url: `/api/v1/quizzes/${id}`, headers, payload: JSON.stringify(body) });
}

// Everything that the quizzes hold, to prove that a refused update leaves it as it was.
function readQuizTables() {
    return {
        quizzes: database.prepare("SELECT * FROM T_QUIZ_QUZ ORDER BY QUZ_ID").all(),
        links: database.prepare("SELECT * FROM T_QUIZ_QUESTION_QQN ORDER BY QQN_QUIZ_ID, QQN_ORDER").all()
    };
}

describe("US-008/CA-27, CA-30, CA-11 and CA-28 - A quiz is updated with its new name and its new ordered questions on the assembled server", () => {
    beforeEach(async () => {
        await createQuiz("Culture générale", questionIds);
        now = "2026-11-29T08:00:00Z";
    });

    it("answers 200 with the quiz in the format of the creation, then keeps the new questions in the order of the request and the others out", async () => {
        const replaced = [spareQuestionIds[0] as string, ...[...questionIds].reverse().slice(0, 9)];

        const response = await updateQuiz(QUIZ_ID, { name: "Culture générale révisée", question_ids: replaced });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ id: QUIZ_ID, name: "Culture générale révisée", question_count: 10, created_at: "2026-11-28T10:00:00.000Z", last_updated_at: "2026-11-29T08:00:00.000Z" });
        expect(database.prepare("SELECT QQN_QUESTION_ID FROM T_QUIZ_QUESTION_QQN WHERE QQN_QUIZ_ID = ? ORDER BY QQN_ORDER").pluck().all(QUIZ_ID)).toEqual(replaced);
        expect((await server.inject({ method: "GET", url: `/api/v1/quizzes/${QUIZ_ID}`, headers: ADMIN })).json()).toEqual({
            id: QUIZ_ID, name: "Culture générale révisée", question_ids: replaced, created_at: "2026-11-28T10:00:00.000Z", last_updated_at: "2026-11-29T08:00:00.000Z"
        });
    });
    it("answers 200 to a new name with the same questions, the id of the quiz written in the body being allowed", async () => {
        const response = await updateQuiz(QUIZ_ID, { id: QUIZ_ID, name: "Culture générale bis", question_ids: questionIds });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toMatchObject({ name: "Culture générale bis", question_count: 10, last_updated_at: "2026-11-29T08:00:00.000Z" });
    });
    it("normalizes the name and answers 200 to a name that only differs from its own by the case, without clashing with itself", async () => {
        const response = await updateQuiz(QUIZ_ID, { name: "  CULTURE   générale ", question_ids: questionIds });

        expect(response.statusCode).toBe(200);
        expect(database.prepare("SELECT QUZ_NAME FROM T_QUIZ_QUZ").pluck().all()).toEqual(["CULTURE générale"]);
    });
});

describe("US-008/CA-31 - An update that repeats the quiz changes nothing on the assembled server", () => {
    it("answers 200 with the quiz as it is and writes nothing, the last update date of a quiz never updated staying null", async () => {
        await createQuiz("Culture générale", questionIds);
        const before = readQuizTables();
        now = "2026-11-29T08:00:00Z";

        const response = await updateQuiz(QUIZ_ID, { name: "  Culture   générale ", question_ids: questionIds });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ id: QUIZ_ID, name: "Culture générale", question_count: 10, created_at: "2026-11-28T10:00:00.000Z", last_updated_at: null });
        expect(readQuizTables()).toEqual(before);
    });
    it("keeps the date of the last real update when the same request comes again later", async () => {
        await createQuiz("Culture générale", questionIds);
        now = "2026-11-29T08:00:00Z";
        await updateQuiz(QUIZ_ID, { name: "Culture générale bis", question_ids: questionIds });
        now = "2026-11-30T09:00:00Z";

        const response = await updateQuiz(QUIZ_ID, { name: "Culture générale bis", question_ids: questionIds });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toMatchObject({ created_at: "2026-11-28T10:00:00.000Z", last_updated_at: "2026-11-29T08:00:00.000Z" });
    });
});

describe("US-008/CA-4, CA-8, CA-29 and CA-33 - A refused update leaves every quiz as it was on the assembled server", () => {
    const UNKNOWN_QUESTION_ID = "018e4f5a-0000-0000-0000-000000000000";
    const UNKNOWN_QUIZ_ID = "019d6cdd-30db-7437-ac57-5826c0695999";
    const NAME_RULES = "Quiz name must be 3 to 40 characters, start with an uppercase letter, end with a letter or digit, and contain only letters, digits, spaces, apostrophes and hyphens.";

    beforeEach(async () => {
        await createQuizAt(OTHER_QUIZ_ID, "2026-11-28T09:00:00Z", "Histoire de France", [...questionIds].reverse());
        await createQuizAt(QUIZ_ID, "2026-11-28T10:00:00Z", "Culture générale");
        now = "2026-11-29T08:00:00Z";
    });

    function expectRefusal(response: Awaited<ReturnType<typeof updateQuiz>>, status: number, error: string, message: string) {
        expect(response.statusCode).toBe(status);
        expect(response.json()).toEqual({ status, error, message });
    }

    it("answers 409 QUIZ_ALREADY_EXISTS to the name of another quiz written in another case, and writes nothing", async () => {
        const before = readQuizTables();

        expectRefusal(await updateQuiz(QUIZ_ID, { name: "HISTOIRE de France", question_ids: [...questionIds].reverse() }), 409, "QUIZ_ALREADY_EXISTS", "A quiz with this name already exists.");

        expect(readQuizTables()).toEqual(before);
    });
    it("answers 404 QUESTION_NOT_FOUND naming the first unknown id, the id of the example of the CDC included, and writes nothing", async () => {
        const before = readQuizTables();

        expectRefusal(await updateQuiz(QUIZ_ID, { name: "Culture générale bis", question_ids: [...questionIds.slice(0, 8), UNKNOWN_QUESTION_ID, ...spareQuestionIds.slice(0, 1)] }),
            404, "QUESTION_NOT_FOUND", `Question not found: ${UNKNOWN_QUESTION_ID}.`);

        expect(readQuizTables()).toEqual(before);
    });
    it("answers 404 NOT_FOUND for the quiz, before it judges the questions, to the id of no quiz", async () => {
        expectRefusal(await updateQuiz(UNKNOWN_QUIZ_ID, { name: "Culture générale bis", question_ids: [UNKNOWN_QUESTION_ID, ...questionIds.slice(1)] }),
            404, "NOT_FOUND", "The requested quiz was not found.");
    });
    it.each([
        ["a name of the wrong form", () => ({ name: "culture", question_ids: questionIds }), 400, "VALIDATION_ERROR", NAME_RULES],
        ["fewer than 10 questions", () => ({ name: "Culture générale bis", question_ids: questionIds.slice(0, 9) }), 400, "VALIDATION_ERROR", "Quiz question_ids must contain at least 10 entries."],
        ["a question twice", () => ({ name: "Culture générale bis", question_ids: [...questionIds.slice(0, 9), ...questionIds.slice(0, 1)] }), 400, "VALIDATION_ERROR", "Quiz question_ids must not contain duplicates."],
        ["an id that is not well formed", () => ({ name: "Culture générale bis", question_ids: [...questionIds.slice(0, 9), "pas-un-uuid"] }), 400, "INVALID_UUID", "The provided ID is not a valid UUID."],
        ["a field that is not one of the quiz", () => ({ name: "Culture générale bis", question_ids: questionIds, difficulty: 3 }), 400, "UNKNOWN_FIELDS", "Unknown field(s): difficulty."],
        ["an id in the body that is not the one of the path", () => ({ id: OTHER_QUIZ_ID, name: "Culture générale bis", question_ids: questionIds }), 400, "ID_MISMATCH", "The ID in the request body does not match the URL parameter."]
    ])("answers its code to %s, and writes nothing", async (_label, bodyOf, status, error, message) => {
        const before = readQuizTables();

        expectRefusal(await updateQuiz(QUIZ_ID, bodyOf()), status, error, message);

        expect(readQuizTables()).toEqual(before);
    });
    it.each(["pas-un-uuid", "019d6cdd-30db-7437-ac57-5826c069522", ""])("answers 400 INVALID_UUID to the id %j in the path, which is not well formed, the empty one of /api/v1/quizzes/ included", async (id) => {
        expectRefusal(await updateQuiz(id, { name: "Culture générale bis", question_ids: questionIds }), 400, "INVALID_UUID", "The provided ID is not a valid UUID.");
    });
});

describe("US-008/CA-45, CA-46, CA-35 and CA-47 - The update of a quiz is protected, typed and counted on the assembled server", () => {
    beforeEach(async () => {
        await createQuiz("Culture générale", questionIds);
    });

    it("answers 401 without a valid token and 403 to a token that is not an administrator's, with or without content type", async () => {
        const body = { name: "Culture générale bis", question_ids: questionIds };
        const answers = [
            await updateQuiz(QUIZ_ID, body, {}), await updateQuiz(QUIZ_ID, body, { "content-type": "application/json" }),
            await updateQuiz(QUIZ_ID, body, { authorization: "Bearer invalid" }), await updateQuiz(QUIZ_ID, body, { authorization: "Bearer player" })
        ];

        expect(answers.map(response => response.statusCode)).toEqual([401, 401, 401, 403]);
        expect(database.prepare("SELECT QUZ_NAME FROM T_QUIZ_QUZ").pluck().all()).toEqual(["Culture générale"]);
    });
    it("answers the native 415 to an update that is not application/json, and writes nothing", async () => {
        const response = await updateQuiz(QUIZ_ID, { name: "Culture générale bis", question_ids: questionIds }, { authorization: "Bearer admin", "content-type": "text/plain" });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toMatchObject({ code: "FST_ERR_CTP_INVALID_MEDIA_TYPE" });
        expect(database.prepare("SELECT QUZ_NAME FROM T_QUIZ_QUZ").pluck().all()).toEqual(["Culture générale"]);
    });
    it("counts the updates: answers 429 to the PUT that passes the limit", async () => {
        await server.stop();
        server = buildServer(3);
        await server.start();

        const statuses: number[] = [];
        for (let attempt = 0; attempt < 3; attempt++) {
            statuses.push((await updateQuiz(QUIZ_ID, {})).statusCode);
        }
        const refused = await updateQuiz(QUIZ_ID, { name: "Culture générale bis", question_ids: questionIds });

        expect([...statuses, refused.statusCode]).toEqual([400, 400, 400, 429]);
        expect(refused.headers["retry-after"]).toBe("60");
    });
});

describe("US-008/decision 179 - An update of a quiz does not touch the games that hold it", () => {
    function readGameTables() {
        return ["T_GAME_GAM", "T_GAME_PARTICIPANT_GPA", "T_GAME_ANSWER_GAA"].map(table => database.prepare(`SELECT * FROM ${table}`).all());
    }

    it("keeps a finished game, its participants and its recorded answers, whatever the quiz becomes", async () => {
        await createQuiz("Culture générale", questionIds);
        new SqliteGameRepository(database).insertIfNoActiveGame({
            id: gameIdOf("019d6cdd-30db-7437-ac57-5826c0697001"), quiz_id: quizIdOf(QUIZ_ID), status: "COMPLETED", created_at: "2026-11-28T11:00:00.000Z", last_updated_at: "2026-11-28T12:00:00.000Z",
            participants: [{ order: 1, name: "Alice" }, { order: 2, name: "Bob" }]
        });
        database.prepare(`INSERT INTO T_GAME_ANSWER_GAA (GAA_ID, GAA_GAME_ID, GAA_QUESTION_ID, GAA_PARTICIPANT_ORDER, GAA_ANSWER, GAA_TIME_MS, GAA_POINTS_EARNED, GAA_CUMULATIVE_SCORE, GAA_CREATED_AT)
            VALUES ('019d6cdd-30db-7437-ac57-5826c0697002', '019d6cdd-30db-7437-ac57-5826c0697001', ?, 1, 'Paris', 1200, 10, 10, '2026-11-28T11:05:00.000Z')`).run(questionIds[0]);
        const before = readGameTables();
        now = "2026-11-29T08:00:00Z";

        const response = await updateQuiz(QUIZ_ID, { name: "Culture générale bis", question_ids: [...questionIds.slice(1), ...spareQuestionIds.slice(0, 1)] });

        expect(response.statusCode).toBe(200);
        expect(readGameTables()).toEqual(before);
    });
});

function deleteQuiz(id: string, headers: Record<string, string> = ADMIN) {
    return server.inject({ method: "DELETE", url: `/api/v1/quizzes/${id}`, headers });
}

const GAME_ID = "019d6cdd-30db-7437-ac57-5826c0698000";

// A game of the quiz in the status given, with a participant and an answer to the first question, written as the hub leaves it.
function addGame(number: number, quizId: string, status: string): string {
    const gameId = `${GAME_ID.slice(0, -1)}${number}`;
    database.prepare("INSERT INTO T_GAME_GAM (GAM_ID, GAM_QUIZ_ID, GAM_STATUS, GAM_CREATED_AT) VALUES (?, ?, ?, ?)").run(gameId, quizId, status, `2026-11-28T11:0${number}:00.000Z`);
    database.prepare("INSERT INTO T_GAME_PARTICIPANT_GPA (GPA_GAME_ID, GPA_NAME, GPA_ORDER) VALUES (?, 'Alice', 1)").run(gameId);
    database.prepare(`INSERT INTO T_GAME_ANSWER_GAA (GAA_ID, GAA_GAME_ID, GAA_QUESTION_ID, GAA_PARTICIPANT_ORDER, GAA_ANSWER, GAA_TIME_MS, GAA_POINTS_EARNED, GAA_CUMULATIVE_SCORE, GAA_CREATED_AT)
        VALUES (?, ?, ?, 1, 'Paris', 1200, 10, 10, '2026-11-28T11:05:00.000Z')`).run(`${GAME_ID.slice(0, -4)}9${String(number).padStart(3, "0")}`, gameId, questionIds[0]);
    return gameId;
}

function storedRows() {
    return ["T_QUIZ_QUZ", "T_QUIZ_QUESTION_QQN", "T_GAME_GAM", "T_GAME_PARTICIPANT_GPA", "T_GAME_ANSWER_GAA", "T_QUESTION_QST"].map(table => database.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all());
}

function readGameIds(): unknown[] {
    return database.prepare("SELECT GAM_ID FROM T_GAME_GAM ORDER BY GAM_ID").pluck().all();
}

describe("US-008/CA-36, CA-37 and CA-39 - A deleted quiz leaves the quizzes and keeps its finished games on the assembled server", () => {
    it("answers 204 without a body, takes the quiz out of the quizzes, and keeps every game with its participants and its answers, and the links of the quiz", async () => {
        await createQuizAt(QUIZ_ID, "2026-11-28T10:00:00Z", "Culture générale");
        await createQuizAt(OTHER_QUIZ_ID, "2026-11-28T10:30:00Z", "Histoire de France", [...questionIds].reverse());
        addGame(1, QUIZ_ID, "COMPLETED");
        addGame(2, QUIZ_ID, "IN_ERROR");
        addGame(3, OTHER_QUIZ_ID, "QUESTION_OPEN");
        const [, ...othersBefore] = storedRows();

        const response = await deleteQuiz(QUIZ_ID);

        expect(response.statusCode).toBe(204);
        expect(response.body).toBe("");
        const [, ...others] = storedRows();
        expect(others).toEqual(othersBefore);
        expect((await readQuizzes()).json<{ data: { id: string }[], total: number }>()).toMatchObject({ data: [{ id: OTHER_QUIZ_ID }], total: 1 });
        expect((await server.inject({ method: "GET", url: `/api/v1/quizzes/${QUIZ_ID}`, headers: ADMIN })).statusCode).toBe(404);
    });
    it("answers 404 NOT_FOUND to the update and to a second deletion of a deleted quiz that was played", async () => {
        await createQuiz("Culture générale", questionIds);
        addGame(1, QUIZ_ID, "COMPLETED");
        await deleteQuiz(QUIZ_ID);
        const before = storedRows();

        const answers = [await updateQuiz(QUIZ_ID, { name: "Culture révisée", question_ids: questionIds }), await deleteQuiz(QUIZ_ID)];

        expect(answers.map(response => response.statusCode)).toEqual([404, 404]);
        expect(storedRows()).toEqual(before);
    });
    it.each([["that has no game", 0], ["that was played", 1]])("deletes a quiz %s, and lets its name be taken again", async (_case, games) => {
        await createQuiz("Culture générale", questionIds);
        Array.from({ length: games }, () => addGame(1, QUIZ_ID, "COMPLETED"));
        nextQuizId = OTHER_QUIZ_ID;

        const response = await deleteQuiz(QUIZ_ID);
        const again = await createQuiz("Culture générale", questionIds);

        expect([response.statusCode, again.statusCode]).toEqual([204, 201]);
    });
});

describe("US-008/CA-38 and US-010/CA-52 - A quiz that the active game carries is not deleted on the assembled server", () => {
    it.each(["PENDING", "OPEN", "QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED", "QUESTION_CLOSED"])("answers 403 QUIZ_IN_USE when the game is %s, and removes nothing, its finished games neither", async (status) => {
        await createQuiz("Culture générale", questionIds);
        addGame(1, QUIZ_ID, "COMPLETED");
        addGame(2, QUIZ_ID, status);
        const before = storedRows();

        const response = await deleteQuiz(QUIZ_ID);

        expect(response.statusCode).toBe(403);
        expect(response.json()).toEqual({ status: 403, error: "QUIZ_IN_USE", message: "Cannot delete this quiz: it is referenced by an active game." });
        expect(storedRows()).toEqual(before);
    });
    it("deletes the quiz, and keeps its finished game and the active game, when the active game carries another quiz", async () => {
        await createQuizAt(QUIZ_ID, "2026-11-28T10:00:00Z", "Culture générale");
        await createQuizAt(OTHER_QUIZ_ID, "2026-11-28T10:30:00Z", "Histoire de France");
        const finished = addGame(1, QUIZ_ID, "COMPLETED");
        const active = addGame(2, OTHER_QUIZ_ID, "OPEN");

        const response = await deleteQuiz(QUIZ_ID);

        expect(response.statusCode).toBe(204);
        expect(readGameIds()).toEqual([finished, active]);
    });
});

describe("US-008/CA-35a - A quiz that the active game carries is not updated on the assembled server", () => {
    const ACTIVE_QUIZ_REFUSAL = { status: 409, error: "QUIZ_IN_USE", message: "Cannot update this quiz: it is referenced by an active game." };

    it.each(["PENDING", "OPEN", "QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED", "QUESTION_CLOSED"])("answers 409 QUIZ_IN_USE when the game is %s, and writes nothing", async (status) => {
        await createQuiz("Culture générale", questionIds);
        addGame(1, QUIZ_ID, status);
        const before = storedRows();

        const response = await updateQuiz(QUIZ_ID, { name: "Culture générale", question_ids: [...questionIds].reverse() });

        expect(response.statusCode).toBe(409);
        expect(response.json()).toEqual(ACTIVE_QUIZ_REFUSAL);
        expect(storedRows()).toEqual(before);
    });
    it("answers 200 to an update that repeats the quiz, which changes nothing of the game", async () => {
        await createQuiz("Culture générale", questionIds);
        addGame(1, QUIZ_ID, "OPEN");

        expect((await updateQuiz(QUIZ_ID, { name: "Culture générale", question_ids: questionIds })).statusCode).toBe(200);
    });
    it("answers 409 QUIZ_ALREADY_EXISTS first to a name that another quiz holds", async () => {
        await createQuizAt(QUIZ_ID, "2026-11-28T10:00:00Z", "Culture générale");
        await createQuizAt(OTHER_QUIZ_ID, "2026-11-28T10:30:00Z", "Histoire de France");
        addGame(1, QUIZ_ID, "OPEN");

        expect((await updateQuiz(QUIZ_ID, { name: "Histoire de France", question_ids: questionIds })).json()).toMatchObject({ error: "QUIZ_ALREADY_EXISTS" });
    });
    it("updates a quiz whose games are finished while the active game carries another quiz", async () => {
        await createQuizAt(QUIZ_ID, "2026-11-28T10:00:00Z", "Culture générale");
        await createQuizAt(OTHER_QUIZ_ID, "2026-11-28T10:30:00Z", "Histoire de France");
        addGame(1, QUIZ_ID, "COMPLETED");
        addGame(2, QUIZ_ID, "IN_ERROR");
        addGame(3, OTHER_QUIZ_ID, "OPEN");

        expect((await updateQuiz(QUIZ_ID, { name: "Culture révisée", question_ids: questionIds })).statusCode).toBe(200);
    });
});

describe("US-008/CA-40 and CA-41 - The id of a deletion is judged before anything is deleted on the assembled server", () => {
    it("answers 404 NOT_FOUND to the id of no quiz, and removes nothing", async () => {
        await createQuizAt(OTHER_QUIZ_ID, "2026-11-28T10:30:00Z", "Histoire de France");
        addGame(1, OTHER_QUIZ_ID, "COMPLETED");
        const before = storedRows();

        const response = await deleteQuiz(QUIZ_ID);

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({ status: 404, error: "NOT_FOUND", message: "The requested quiz was not found." });
        expect(storedRows()).toEqual(before);
    });
    it.each(["pas-un-uuid", "019d6cdd-30db-7437-ac57-5826c069522", ""])("answers 400 INVALID_UUID to the id %j, which is not well formed", async (id) => {
        await createQuiz("Culture générale", questionIds);

        const response = await deleteQuiz(id);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." });
        expect(database.prepare("SELECT COUNT(*) FROM T_QUIZ_QUZ").pluck().get()).toBe(1);
    });
});

describe("US-008/CA-42 - A deletion ignores its body and its content type on the assembled server", () => {
    it.each([
        ["a body that is not JSON", { ...ADMIN }, "{bad"],
        ["a text body", { authorization: "Bearer admin", "content-type": "text/plain" }, "bye"],
        ["no content type", { authorization: "Bearer admin" }, undefined]
    ])("deletes the quiz and answers 204 with %s", async (_label, headers, payload) => {
        await createQuiz("Culture générale", questionIds);

        const response = await server.inject({ method: "DELETE", url: `/api/v1/quizzes/${QUIZ_ID}`, headers, payload });

        expect(response.statusCode).toBe(204);
        expect(database.prepare("SELECT COUNT(*) FROM T_QUIZ_QUZ").pluck().get()).toBe(0);
    });
});

describe("US-008/CA-45, CA-46 and CA-47 - The deletion of a quiz is protected and counted on the assembled server", () => {
    beforeEach(async () => {
        await createQuiz("Culture générale", questionIds);
    });

    it("answers 401 without a valid token and 403 to a token that is not an administrator's, and removes nothing", async () => {
        const answers = [await deleteQuiz(QUIZ_ID, {}), await deleteQuiz(QUIZ_ID, { authorization: "Bearer invalid" }), await deleteQuiz(QUIZ_ID, { authorization: "Bearer player" })];

        expect(answers.map(response => response.statusCode)).toEqual([401, 401, 403]);
        expect(database.prepare("SELECT COUNT(*) FROM T_QUIZ_QUZ").pluck().get()).toBe(1);
    });
    it("counts the deletions: answers 429 to the DELETE that passes the limit, and removes nothing", async () => {
        await server.stop();
        server = buildServer(3);
        await server.start();

        const answered = await Promise.all([1, 2, 3].map(() => deleteQuiz("pas-un-uuid")));
        const refused = await deleteQuiz(QUIZ_ID);

        expect([...answered.map(response => response.statusCode), refused.statusCode]).toEqual([400, 400, 400, 429]);
        expect(refused.headers["retry-after"]).toBe("60");
        expect(database.prepare("SELECT COUNT(*) FROM T_QUIZ_QUZ").pluck().get()).toBe(1);
    });
});

describe("US-008/decision 175 - A deletion that fails removes nothing on the assembled server", () => {
    it("answers the standard 500 and keeps the quiz and its links when the quiz itself cannot be removed", async () => {
        await createQuiz("Culture générale", questionIds);
        database.prepare("CREATE TRIGGER T_QUIZ_REFUSES_DELETE BEFORE DELETE ON T_QUIZ_QUZ BEGIN SELECT RAISE(ABORT, 'refused'); END").run();
        const before = storedRows();

        const response = await deleteQuiz(QUIZ_ID);

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(INTERNAL_ERROR_BODY);
        expect(storedRows()).toEqual(before);
    });
});
