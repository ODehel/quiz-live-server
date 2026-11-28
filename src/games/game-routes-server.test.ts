import { QuizServer } from "../quiz-server";
import { QuizServerConfiguration } from "../quiz-server-configuration.interface";
import { TokenRouteConfiguration } from "../authentication/token-route-configuration.interface";
import { ThemeRouteConfiguration } from "../themes/theme-route-configuration.interface";
import { WsRouteConfiguration } from "../websocket/ws-route-configuration.interface";
import { QuestionRouteConfiguration } from "../questions/question-route-configuration.interface";
import { QuizRouteConfiguration } from "../quizzes/quiz-route-configuration.interface";
import { GameRouteConfiguration } from "./game-route-configuration.interface";
import { TokenValidator } from "../authentication/token-validator.interface";
import { TokenDecoder } from "../authentication/token-decoder.interface";
import authenticationMiddleware from "../authentication/authentication-middleware";
import rateLimitMiddleware from "../infrastructure/rate-limit-middleware";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { UserRole } from "../users/user-role";
import { SqliteQuizRepository } from "../quizzes/sqlite-quiz-repository";
import { SqliteGameRepository } from "./sqlite-game-repository";
import { QuizRepositoryExistenceChecker } from "./quiz-repository-existence-checker";
import { DefaultGameService } from "./default-game-service";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The game routes on the whole hub (real service, real repositories on an in-memory database), asked as an administrator would.
const QUIZ_ID = "019d6cdd-30db-7437-ac57-5826c0695222";
const GAME_ID = "019d9a00-0000-7000-8000-000000000001";
const OTHER_GAME_ID = "019d9a00-0000-7000-8000-000000000002";
const INVALID_TOKEN = "invalid";
const ADMIN_TOKEN = "admin";
const ADMIN = { authorization: "Bearer admin", "content-type": "application/json" };

let memoryDatabase: Database.Database;
let now: string;
let nextGameId: string;
let server: QuizServer;
let tokenValidator: TokenValidator;
let tokenDecoder: TokenDecoder;

function buildServer(maxRequestsPerMinute: number): QuizServer {
    const adminProtection = { tokenValidator, tokenDecoder, middleware: authenticationMiddleware };
    const gameRouteConfiguration: GameRouteConfiguration = {
        ...adminProtection,
        gameService: new DefaultGameService({ now: () => new Date(now) }, { generate: () => nextGameId }, new SqliteGameRepository(memoryDatabase),
            new QuizRepositoryExistenceChecker(new SqliteQuizRepository(memoryDatabase)), new UuidFormatValidator())
    };
    const hubConfiguration: QuizServerConfiguration = {
        clock: { now: () => new Date() }, network: { networkInterfaces: () => ({}) }, port: 0,
        rateLimitMiddleware: async (app) => { await rateLimitMiddleware(app, { maxRequestsPerMinute }) }
    };
    return new QuizServer(hubConfiguration, {} as TokenRouteConfiguration, adminProtection as unknown as ThemeRouteConfiguration, {} as WsRouteConfiguration,
        adminProtection as unknown as QuestionRouteConfiguration, adminProtection as unknown as QuizRouteConfiguration, gameRouteConfiguration);
}

beforeEach(async () => {
    now = "2026-11-28T10:00:00Z";
    nextGameId = GAME_ID;
    vi.spyOn(console, "log").mockImplementation(() => { });
    memoryDatabase = new Database(":memory:");
    new SqliteQuizRepository(memoryDatabase);
    memoryDatabase.prepare("INSERT INTO T_QUIZ_QUZ (QUZ_ID, QUZ_NAME, QUZ_CREATED_AT) VALUES (?, ?, ?)").run(QUIZ_ID, "Culture générale", "2026-11-28T08:00:00.000Z");
    tokenValidator = { validateToken: vi.fn((token: string) => token !== INVALID_TOKEN), inspectToken: vi.fn() };
    tokenDecoder = { decode: vi.fn((token: string) => ({ role: token === ADMIN_TOKEN ? UserRole.ADMIN : UserRole.PLAYER })) };
    server = buildServer(1000);
    await server.start();
});

afterEach(async () => {
    vi.restoreAllMocks();
    await server.stop();
    memoryDatabase.close();
});

function createGame(participants: unknown, quizId: unknown = QUIZ_ID) {
    return server.inject({ method: "POST", url: "/api/v1/games", headers: ADMIN, payload: JSON.stringify({ quiz_id: quizId, participants }) });
}

describe("US-010/CA-1, CA-2, CA-4 and CA-10 - A game is created for a quiz and its participants on the assembled server", () => {
    it("answers 201 with the PENDING game, then keeps the participants in the order of the request", async () => {
        const response = await createGame(["Zoé", "Alice", "Bob"]);

        expect(response.statusCode).toBe(201);
        expect(response.json()).toEqual({
            id: GAME_ID, quiz_id: QUIZ_ID, status: "PENDING", created_at: "2026-11-28T10:00:00.000Z", last_updated_at: null,
            participants: [{ order: 1, name: "Zoé" }, { order: 2, name: "Alice" }, { order: 3, name: "Bob" }]
        });
        expect(memoryDatabase.prepare("SELECT GPA_NAME FROM T_GAME_PARTICIPANT_GPA WHERE GPA_GAME_ID = ? ORDER BY GPA_ORDER").pluck().all(GAME_ID)).toEqual(["Zoé", "Alice", "Bob"]);
    });
});

function countOf(table: string): unknown {
    return memoryDatabase.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get();
}

describe("US-010/CA-6 - The quiz of a game must exist, on the assembled server", () => {
    it("answers 404 QUIZ_NOT_FOUND to a well formed id that is not the id of a quiz, the id of the example of the CDC included, and stores nothing", async () => {
        const response = await createGame(["Alice"], "018e4f5a-0000-0000-0000-000000000000");

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({ status: 404, error: "QUIZ_NOT_FOUND", message: "The requested quiz was not found." });
        expect(countOf("T_GAME_GAM")).toBe(0);
    });
    it("answers 404 QUIZ_NOT_FOUND to the id of an existing quiz written in uppercase: the id is compared as received", async () => {
        const response = await createGame(["Alice"], QUIZ_ID.toUpperCase());

        expect(response.statusCode).toBe(404);
        expect(response.json()).toMatchObject({ error: "QUIZ_NOT_FOUND" });
        expect(countOf("T_GAME_GAM")).toBe(0);
    });
});

describe("US-010/CA-7 - A single game is active at a time, on the assembled server", () => {
    it("answers 409 ACTIVE_GAME_EXISTS to a second creation, with the message of the CDC, and keeps the first game alone", async () => {
        await createGame(["Alice"]);
        nextGameId = OTHER_GAME_ID;

        const response = await createGame(["Bob"]);

        expect(response.statusCode).toBe(409);
        expect(response.json()).toEqual({ status: 409, error: "ACTIVE_GAME_EXISTS", message: "A game is already active. Delete it before creating a new one." });
        expect(memoryDatabase.prepare("SELECT GAM_ID FROM T_GAME_GAM").pluck().all()).toEqual([GAME_ID]);
        expect(memoryDatabase.prepare("SELECT GPA_NAME FROM T_GAME_PARTICIPANT_GPA").pluck().all()).toEqual(["Alice"]);
    });
    it.each(["COMPLETED", "IN_ERROR"])("answers 201 to a creation when the only other game is %s", async (status) => {
        await createGame(["Alice"]);
        memoryDatabase.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = ?").run(status);
        nextGameId = OTHER_GAME_ID;

        const response = await createGame(["Alice"]);

        expect(response.statusCode).toBe(201);
        expect(countOf("T_GAME_GAM")).toBe(2);
    });
    it.each(["OPEN", "QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED", "QUESTION_CLOSED"])("answers 409 to a creation when the other game is %s", async (status) => {
        await createGame(["Alice"]);
        memoryDatabase.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = ?").run(status);
        nextGameId = OTHER_GAME_ID;

        const response = await createGame(["Bob"]);

        expect(response.statusCode).toBe(409);
    });
});

describe("US-010/CA-5, CA-8, CA-9, CA-9a, CA-11, CA-13 and CA-14 - A creation that is not valid is refused and stores nothing, on the assembled server", () => {
    const TOO_MANY = Array.from({ length: 11 }, (_, index) => `Joueur ${index + 1}`);

    it.each([
        ["a quiz id that is not well formed", { quiz_id: "pas-un-uuid", participants: ["Alice"] }, "INVALID_UUID", "The provided ID is not a valid UUID."],
        ["no participant", { quiz_id: QUIZ_ID, participants: [] }, "VALIDATION_ERROR", "Game participants must contain 1 to 10 entries."],
        ["11 participants", { quiz_id: QUIZ_ID, participants: TOO_MANY }, "VALIDATION_ERROR", "Game participants must contain 1 to 10 entries."],
        ["an empty name", { quiz_id: QUIZ_ID, participants: [""] }, "VALIDATION_ERROR", "Participant name must be a string of 1 to 50 characters."],
        ["a name of 51 characters", { quiz_id: QUIZ_ID, participants: ["A".repeat(51)] }, "VALIDATION_ERROR", "Participant name must be a string of 1 to 50 characters."],
        ["a name that is not a string", { quiz_id: QUIZ_ID, participants: [42] }, "VALIDATION_ERROR", "Participant name must be a string of 1 to 50 characters."],
        ["a name twice", { quiz_id: QUIZ_ID, participants: ["Alice", "Bob", "Alice"] }, "VALIDATION_ERROR", 'Participant name "Alice" is not unique.'],
        ["a field that is not part of the creation", { quiz_id: QUIZ_ID, participants: ["Alice"], status: "OPEN" }, "UNKNOWN_FIELDS", "Unknown field(s): status."],
        ["no participants field", { quiz_id: QUIZ_ID }, "VALIDATION_ERROR", "Game participants is required."],
        ["no quiz_id field", { participants: ["Alice"] }, "VALIDATION_ERROR", "Game quiz_id is required."]
    ])("answers 400 %s", async (_label, body, error, message) => {
        const response = await server.inject({ method: "POST", url: "/api/v1/games", headers: ADMIN, payload: JSON.stringify(body) });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error, message });
        expect(countOf("T_GAME_GAM")).toBe(0);
        expect(countOf("T_GAME_PARTICIPANT_GPA")).toBe(0);
    });
    it("answers 400 INVALID_BODY to a body that is JSON but not an object", async () => {
        const response = await server.inject({ method: "POST", url: "/api/v1/games", headers: ADMIN, payload: "[]" });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: "INVALID_BODY", message: "Request body must be a JSON object." });
    });
});

describe("US-010/CA-12 - A creation whose content type is not application/json is refused with 415, on the assembled server", () => {
    it("answers the native 415 and stores nothing", async () => {
        const response = await server.inject({ method: "POST", url: "/api/v1/games", headers: { authorization: "Bearer admin", "content-type": "application/json; charset=latin1" }, payload: "{}" });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toMatchObject({ code: "FST_ERR_CTP_INVALID_MEDIA_TYPE", statusCode: 415 });
        expect(countOf("T_GAME_GAM")).toBe(0);
    });
});

describe("US-010/CA-53, CA-54 and CA-56 - The game resource is protected and names its methods, on the assembled server", () => {
    const PAYLOAD = JSON.stringify({ quiz_id: QUIZ_ID, participants: ["Alice"] });

    it("answers 401 to a creation without a valid token, 403 to a token that is not an administrator's, and creates nothing", async () => {
        const withoutToken = await server.inject({ method: "POST", url: "/api/v1/games", headers: { "content-type": "application/json" }, payload: PAYLOAD });
        const invalid = await server.inject({ method: "POST", url: "/api/v1/games", headers: { authorization: `Bearer ${INVALID_TOKEN}`, "content-type": "application/json" }, payload: PAYLOAD });
        const player = await server.inject({ method: "POST", url: "/api/v1/games", headers: { authorization: "Bearer player", "content-type": "application/json" }, payload: PAYLOAD });

        expect([withoutToken.statusCode, invalid.statusCode, player.statusCode]).toEqual([401, 401, 403]);
        expect(countOf("T_GAME_GAM")).toBe(0);
    });
    it.each(["GET", "PUT", "PATCH", "DELETE"] as const)("answers 405 METHOD_NOT_ALLOWED with Allow POST to an administrator's %s on /api/v1/games, the only method served on it for now", async (method) => {
        const response = await server.inject({ method, url: "/api/v1/games", headers: { authorization: "Bearer admin" } });

        expect(response.statusCode).toBe(405);
        expect(response.headers["allow"]).toBe("POST");
        expect(response.json()).toEqual({ status: 405, error: "METHOD_NOT_ALLOWED", message: `HTTP method ${method} is not allowed on this resource.` });
    });
    it.each(["GET", "PUT", "PATCH", "DELETE"] as const)("answers 404 NOT_FOUND to an administrator's %s on a game by id, which no route serves yet", async (method) => {
        const response = await server.inject({ method, url: `/api/v1/games/${GAME_ID}`, headers: { authorization: "Bearer admin" } });

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({ status: 404, error: "NOT_FOUND", message: "The requested resource was not found." });
    });
});

describe("US-010/CA-55 - The creation of a game is counted by the rate limit, on the assembled server", () => {
    it("answers 429 RATE_LIMIT_EXCEEDED with Retry-After 60 to the request that passes the limit", async () => {
        await server.stop();
        server = buildServer(3);
        await server.start();

        const answered = [await createGame([]), await createGame([]), await createGame([])];
        const refused = await createGame(["Alice"]);

        expect(answered.map(response => response.statusCode)).toEqual([400, 400, 400]);
        expect(refused.json()).toEqual({ status: 429, error: "RATE_LIMIT_EXCEEDED", message: "Too many requests. Please retry in 60 seconds." });
        expect(refused.headers["retry-after"]).toBe("60");
        expect(refused.statusCode).toBe(429);
        expect(countOf("T_GAME_GAM")).toBe(0);
    });
});
