import { INTERNAL_ERROR_BODY } from "../test-support/internal-error-body";
import { QuizServer } from "../quiz-server";
import { routesProtectedBy } from "../test-support/routes-protected-by";
import { rateLimitedTo, serverConfiguration } from "../test-support/server-configuration";
import { GameRouteConfiguration } from "./game-route-configuration.interface";
import { TokenValidator } from "../authentication/token-validator.interface";
import { TokenDecoder } from "../authentication/token-decoder.interface";
import authenticationMiddleware from "../authentication/authentication-middleware";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { UserRole } from "../users/user-role";
import { SqliteQuizRepository } from "../quizzes/sqlite-quiz-repository";
import { SqliteQuestionRepository } from "../questions/sqlite-question-repository";
import { SqliteGameRepository } from "./sqlite-game-repository";
import { QuizRepositoryExistenceChecker } from "./quiz-repository-existence-checker";
import { QuizRepositoryQuizSummaries } from "./quiz-repository-quiz-summaries";
import { ConnectionRegistryGameStartAnnouncer } from "./connection-registry-game-start-announcer";
import { ConnectionRegistryGameAbandonmentAnnouncer } from "./connection-registry-game-abandonment-announcer";
import { ConnectionRegistryGameCompletionAnnouncer } from "./connection-registry-game-completion-announcer";
import { QuestionTimer } from "../websocket/question-timer";
import { DefaultGameResultsService } from "./default-game-results-service";
import { DefaultGameService } from "./default-game-service";
import { SqliteThemeRepository } from "../themes/sqlite-theme-repository";
import { questionIdOf } from "../questions/question-id";
import { buzzerSubOf } from "./buzzer-sub";
import { ConnectionRegistry } from "../websocket/connection-registry";
import { SystemSounds } from "../websocket/system-sounds";
import { ConnectionRegistryConnectedBuzzers } from "./connection-registry-connected-buzzers";
import { WebSocket } from "ws";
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
let registry: ConnectionRegistry;
let server: QuizServer;
let tokenValidator: TokenValidator;
let tokenDecoder: TokenDecoder;

function buildServer(maxRequestsPerMinute: number): QuizServer {
    const adminProtection = { tokenValidator, tokenDecoder, middleware: authenticationMiddleware };
    const gameRouteConfiguration: GameRouteConfiguration = {
        ...adminProtection,
        gameService: new DefaultGameService({ now: () => new Date(now) }, { generate: () => nextGameId }, new SqliteGameRepository(memoryDatabase),
            new QuizRepositoryExistenceChecker(new SqliteQuizRepository(memoryDatabase)), new UuidFormatValidator(), new ConnectionRegistryConnectedBuzzers(registry), { forgetGame: () => { } },
            new QuizRepositoryQuizSummaries(new SqliteQuizRepository(memoryDatabase)), new ConnectionRegistryGameStartAnnouncer(registry, new SystemSounds(registry, { systemSoundSent: () => { }, systemSoundNoTargets: () => { }, systemSoundSendFailed: () => { }, systemSoundTargetNotConnected: () => { } })), new ConnectionRegistryGameAbandonmentAnnouncer(registry, new QuestionTimer()), new ConnectionRegistryGameCompletionAnnouncer(registry, new SqliteGameRepository(memoryDatabase), { usernameOf: () => Promise.resolve('quiz_buzzer_01') }), new SqliteGameRepository(memoryDatabase)),
        gameResultsService: new DefaultGameResultsService(new SqliteGameRepository(memoryDatabase), new SqliteGameRepository(memoryDatabase), new SqliteQuizRepository(memoryDatabase), new UuidFormatValidator()),
        uuidValidator: new UuidFormatValidator()
    };
    return new QuizServer({ ...routesProtectedBy(adminProtection), server: serverConfiguration({ rateLimitMiddleware: rateLimitedTo(maxRequestsPerMinute) }), game: gameRouteConfiguration });
}

beforeEach(async () => {
    now = "2026-11-28T10:00:00Z";
    nextGameId = GAME_ID;
    vi.spyOn(console, "log").mockImplementation(() => { });
    registry = new ConnectionRegistry({ now: () => new Date(now) });
    memoryDatabase = new Database(":memory:");
    new SqliteQuizRepository(memoryDatabase);
    new SqliteQuestionRepository(memoryDatabase);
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

function connectBuzzer(sub: string, username: string): void {
    registry.registerBuzzer(buzzerSubOf(sub), {} as WebSocket, username);
}

function startGame(id: string, headers: Record<string, string> = { authorization: "Bearer admin" }) {
    return server.inject({ method: "POST", url: `/api/v1/games/${id}/start`, headers });
}

function listGames(query = "", headers: Record<string, string> = { authorization: "Bearer admin" }) {
    return server.inject({ method: "GET", url: `/api/v1/games${query}`, headers });
}

function getGame(id: string) {
    return server.inject({ method: "GET", url: `/api/v1/games/${id}`, headers: ADMIN });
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
    it.each([
        ["PUT", "/api/v1/games", "GET, POST"], ["PATCH", "/api/v1/games", "GET, POST"], ["DELETE", "/api/v1/games", "GET, POST"],
        ["POST", `/api/v1/games/${GAME_ID}`, "GET, PUT, PATCH, DELETE"], ["POST", `/api/v1/games/${GAME_ID}/results`, "GET"], ["PUT", `/api/v1/games/${GAME_ID}/results`, "GET"],
        ["PATCH", `/api/v1/games/${GAME_ID}/results`, "GET"], ["DELETE", `/api/v1/games/${GAME_ID}/results`, "GET"]
    ] as const)("answers 405 METHOD_NOT_ALLOWED to an administrator's %s on %s, with the methods served on it in Allow (%s)", async (method, url, allow) => {
        const response = await server.inject({ method, url, headers: { authorization: "Bearer admin" } });

        expect(response.statusCode).toBe(405);
        expect(response.headers["allow"]).toBe(allow);
        expect(response.json()).toEqual({ status: 405, error: "METHOD_NOT_ALLOWED", message: `HTTP method ${method} is not allowed on this resource.` });
    });
    it.each(["HEAD", "OPTIONS"] as const)("answers 405 with Allow GET, PUT, PATCH, DELETE, without HEAD or OPTIONS in it, to an administrator's %s on a game by id", async (method) => {
        const response = await server.inject({ method, url: `/api/v1/games/${GAME_ID}`, headers: { authorization: "Bearer admin" } });

        expect(response.statusCode).toBe(405);
        expect(response.headers["allow"]).toBe("GET, PUT, PATCH, DELETE");
    });
    it("answers 405 with Allow GET, PUT, PATCH, DELETE to an administrator's POST on the game resource with a trailing slash", async () => {
        const response = await server.inject({ method: "POST", url: "/api/v1/games/", headers: { authorization: "Bearer admin" } });

        expect(response.statusCode).toBe(405);
        expect(response.headers["allow"]).toBe("GET, PUT, PATCH, DELETE");
    });
    it.each(["PATCH", "PUT"] as const)("judges a %s on the game resource with a trailing slash as an update of an empty id: 400 INVALID_UUID, as the read and the delete do", async (method) => {
        const response = await server.inject({ method, url: "/api/v1/games/", headers: ADMIN, payload: '{"status":"COMPLETED"}' });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." });
    });
    it("answers 401 to a PUT on a game by id without a valid token, before its content type is judged", async () => {
        const response = await server.inject({ method: "PUT", url: `/api/v1/games/${GAME_ID}`, headers: { authorization: `Bearer ${INVALID_TOKEN}` } });

        expect(response.statusCode).toBe(401);
    });
});

describe("US-010/CA-15 to CA-18 - The games are listed, on the assembled server", () => {
    it("answers the games, whatever their status, the most recent first, each with its six fields, the name of its quiz and its participants in the order of the request", async () => {
        const first = await createGame(["Zoé", "Alice"]);
        memoryDatabase.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'COMPLETED', GAM_LAST_UPDATED_AT = ?").run("2026-11-28T11:30:00.000Z");
        now = "2026-11-28T12:00:00Z";
        nextGameId = OTHER_GAME_ID;
        const second = await createGame(["Bob"]);

        const response = await listGames();

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({
            data: [{ ...second.json<object>(), quiz_name: "Culture générale" }, { ...first.json<object>(), quiz_name: "Culture générale", status: "COMPLETED", last_updated_at: "2026-11-28T11:30:00.000Z" }],
            page: 1, limit: 20, total: 2, total_pages: 1
        });
        expect(response.json<{ data: object[] }>().data.map(game => Object.keys(game).sort())).toEqual(Array(2).fill(["created_at", "id", "last_updated_at", "participants", "quiz_id", "quiz_name", "status"]));
    });
    it("answers the page and the limit asked for, with the total of the games and of the pages", async () => {
        await createGame(["Alice"]);
        memoryDatabase.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'COMPLETED'").run();
        now = "2026-11-28T12:00:00Z";
        nextGameId = OTHER_GAME_ID;
        await createGame(["Bob"]);

        const response = await listGames("?page=2&limit=1");

        expect(response.json()).toMatchObject({ data: [{ id: GAME_ID }], page: 2, limit: 1, total: 2, total_pages: 2 });
    });
});

describe("US-010/CA-53 to CA-55 - The list of the games is protected and counted by the rate limit, on the assembled server", () => {
    it("answers 401 without a valid token and 403 to a token that is not an administrator's", async () => {
        const withoutToken = await listGames("", {});
        const invalid = await listGames("", { authorization: `Bearer ${INVALID_TOKEN}` });
        const player = await listGames("", { authorization: "Bearer player" });

        expect([withoutToken.statusCode, invalid.statusCode, player.statusCode]).toEqual([401, 401, 403]);
    });
    it("answers 429 RATE_LIMIT_EXCEEDED with Retry-After 60 to the list that passes the limit", async () => {
        await server.stop();
        server = buildServer(3);
        await server.start();

        const statuses: number[] = [];
        let last = await listGames();
        for (let request = 1; request < 4; request++) {
            statuses.push(last.statusCode);
            last = await listGames();
        }

        expect([...statuses, last.statusCode]).toEqual([200, 200, 200, 429]);
        expect(last.headers["retry-after"]).toBe("60");
    });
});

describe("US-010/CA-19 - A game is read by its id, on the assembled server", () => {
    it("answers 200 with the game as it was created, its participants in the order of the request, and nothing else than its six fields", async () => {
        const created = await createGame(["Zoé", "Alice", "Bob"]);

        const response = await getGame(GAME_ID);

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(created.json());
        expect(Object.keys(response.json<object>()).sort()).toEqual(["created_at", "id", "last_updated_at", "participants", "quiz_id", "status"]);
    });
    it("answers the status and the last update date the game has now, and the game of the id among several", async () => {
        await createGame(["Alice"]);
        memoryDatabase.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'COMPLETED', GAM_LAST_UPDATED_AT = ?").run("2026-11-28T11:30:00.000Z");
        nextGameId = OTHER_GAME_ID;
        await createGame(["Bob", "Charlie"]);

        const completed = await getGame(GAME_ID);
        const pending = await getGame(OTHER_GAME_ID);

        expect(completed.json()).toMatchObject({ id: GAME_ID, status: "COMPLETED", last_updated_at: "2026-11-28T11:30:00.000Z", participants: [{ order: 1, name: "Alice" }] });
        expect(pending.json()).toMatchObject({ id: OTHER_GAME_ID, status: "PENDING", last_updated_at: null, participants: [{ order: 1, name: "Bob" }, { order: 2, name: "Charlie" }] });
    });
    it("ignores the query string of the request", async () => {
        await createGame(["Alice"]);

        const response = await server.inject({ method: "GET", url: `/api/v1/games/${GAME_ID}?page=2`, headers: ADMIN });

        expect(response.statusCode).toBe(200);
    });
});

describe("US-010/CA-20 and CA-21 - A game that does not exist or an id that is not well formed is refused, on the assembled server", () => {
    it("answers 404 NOT_FOUND to a well formed id that is not the id of a game", async () => {
        await createGame(["Alice"]);

        const response = await getGame(OTHER_GAME_ID);

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({ status: 404, error: "NOT_FOUND", message: "The requested game was not found." });
    });
    it("answers 404 NOT_FOUND to the id of an existing game written in uppercase: the id is compared as received", async () => {
        await createGame(["Alice"]);

        const response = await getGame(GAME_ID.toUpperCase());

        expect(response.statusCode).toBe(404);
        expect(response.json()).toMatchObject({ error: "NOT_FOUND" });
    });
    it.each(["pas-un-uuid", "019d9a00-0000-7000-8000-00000000000", "%20", ""])("answers 400 INVALID_UUID to the id %j", async (id) => {
        const response = await getGame(id);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." });
    });
});

describe("US-010/CA-53 and CA-54 - Reading a game is protected, before the id is judged, on the assembled server", () => {
    it("answers 401 without a valid token and 403 to a token that is not an administrator's, even for an id that is not well formed", async () => {
        await createGame(["Alice"]);

        const withoutToken = await server.inject({ method: "GET", url: `/api/v1/games/${GAME_ID}` });
        const invalid = await server.inject({ method: "GET", url: "/api/v1/games/pas-un-uuid", headers: { authorization: `Bearer ${INVALID_TOKEN}` } });
        const player = await server.inject({ method: "GET", url: "/api/v1/games/pas-un-uuid", headers: { authorization: "Bearer player" } });

        expect([withoutToken.statusCode, invalid.statusCode, player.statusCode]).toEqual([401, 401, 403]);
        expect(player.json()).toEqual({ status: 403, error: "FORBIDDEN", message: "You do not have permission to perform this action." });
    });
});

describe("US-010/CA-57 - A failure of the database is answered with the standard 500 when a game is read, started, updated or deleted, on the assembled server", () => {
    it.each([
        ["read", getGame],
        ["started", (id: string) => startGame(id)],
        ["updated", (id: string) => patchGame(id, COMPLETE)],
        ["replaced", (id: string) => putGame(id, COMPLETE)],
        ["deleted", (id: string) => deleteGame(id)]
    ])("answers the standard body, without the technical message, to a game %s", async (_label, ask) => {
        memoryDatabase.prepare("DROP TABLE T_GAME_PARTICIPANT_GPA").run();
        memoryDatabase.prepare("DROP TABLE T_GAME_GAM").run();

        const response = await ask(GAME_ID);

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(INTERNAL_ERROR_BODY);
    });
});

describe("US-010/CA-55 - The reading, the start, the update and the deletion of a game are counted by the rate limit, on the assembled server", () => {
    it.each([
        ["reading", getGame],
        ["reading of the results (US-013 CA-13)", (id: string) => getResults(id)],
        ["start", (id: string) => startGame(id)],
        ["update", (id: string) => patchGame(id, COMPLETE)],
        ["replacement", (id: string) => putGame(id, COMPLETE)],
        ["deletion", (id: string) => deleteGame(id)]
    ])("answers 429 RATE_LIMIT_EXCEEDED with Retry-After 60 to the %s that passes the limit", async (_label, ask) => {
        await server.stop();
        server = buildServer(3);
        await server.start();

        const answered = [await ask(GAME_ID), await ask(GAME_ID), await ask(GAME_ID)];
        const refused = await ask(GAME_ID);

        expect(answered.map(response => response.statusCode)).toEqual([404, 404, 404]);
        expect(refused.statusCode).toBe(429);
        expect(refused.json()).toEqual({ status: 429, error: "RATE_LIMIT_EXCEEDED", message: "Too many requests. Please retry in 60 seconds." });
        expect(refused.headers["retry-after"]).toBe("60");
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

describe("US-010/CA-59, CA-65, CA-66 and CA-68 - A game is started and the buzzers connected are assigned to its participants, on the assembled server", () => {
    it("answers 200 with the game OPEN and the username of the buzzer of each participant, writes the subjects, and leaves the buzzer out of the other routes", async () => {
        await createGame(["Alice", "Bob", "Charlie"]);
        connectBuzzer("sub-03", "quiz_buzzer_03");
        registry.registerAdmin({} as WebSocket, "admin");
        connectBuzzer("sub-01", "quiz_buzzer_01");
        now = "2026-11-28T10:05:00Z";

        const response = await startGame(GAME_ID);

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({
            id: GAME_ID, quiz_id: QUIZ_ID, status: "OPEN", created_at: "2026-11-28T10:00:00.000Z", last_updated_at: "2026-11-28T10:05:00.000Z",
            participants: [
                { order: 1, name: "Alice", buzzer_username: "quiz_buzzer_03" }, { order: 2, name: "Bob", buzzer_username: "quiz_buzzer_01" }, { order: 3, name: "Charlie", buzzer_username: null }
            ]
        });
        expect(memoryDatabase.prepare("SELECT GPA_ORDER, GPA_BUZZER_SUB FROM T_GAME_PARTICIPANT_GPA ORDER BY GPA_ORDER").all()).toEqual([
            { GPA_ORDER: 1, GPA_BUZZER_SUB: "sub-03" }, { GPA_ORDER: 2, GPA_BUZZER_SUB: "sub-01" }, { GPA_ORDER: 3, GPA_BUZZER_SUB: null }
        ]);
        expect((await getGame(GAME_ID)).json()).toEqual({
            id: GAME_ID, quiz_id: QUIZ_ID, status: "OPEN", created_at: "2026-11-28T10:00:00.000Z", last_updated_at: "2026-11-28T10:05:00.000Z",
            participants: [{ order: 1, name: "Alice" }, { order: 2, name: "Bob" }, { order: 3, name: "Charlie" }]
        });
    });
    it("gives the place of its first connection to a buzzer that reconnected without leaving, and the last place to one that left and came back", async () => {
        await createGame(["Alice", "Bob", "Charlie"]);
        now = "2026-11-28T10:01:00Z";
        connectBuzzer("sub-A", "quiz_buzzer_01");
        now = "2026-11-28T10:02:00Z";
        connectBuzzer("sub-B", "quiz_buzzer_02");
        now = "2026-11-28T10:03:00Z";
        connectBuzzer("sub-C", "quiz_buzzer_03");
        now = "2026-11-28T10:04:00Z";
        connectBuzzer("sub-A", "quiz_buzzer_01");
        registry.deleteBuzzer(buzzerSubOf("sub-B"));
        connectBuzzer("sub-B", "quiz_buzzer_02");

        const response = await startGame(GAME_ID);

        expect(response.json<{ participants: object[] }>().participants).toEqual([
            { order: 1, name: "Alice", buzzer_username: "quiz_buzzer_01" }, { order: 2, name: "Bob", buzzer_username: "quiz_buzzer_03" }, { order: 3, name: "Charlie", buzzer_username: "quiz_buzzer_02" }
        ]);
    });
});

describe("US-010/CA-62 to CA-64 - A game that cannot be started is refused and left as it is, on the assembled server", () => {
    it("answers 422 INVALID_TRANSITION to a second start, keeps the buzzers of the first and the date of the opening", async () => {
        await createGame(["Alice", "Bob"]);
        connectBuzzer("sub-01", "quiz_buzzer_01");
        now = "2026-11-28T10:05:00Z";
        await startGame(GAME_ID);
        connectBuzzer("sub-02", "quiz_buzzer_02");
        now = "2026-11-28T10:09:00Z";

        const response = await startGame(GAME_ID);

        expect(response.statusCode).toBe(422);
        expect(response.json()).toEqual({ status: 422, error: "INVALID_TRANSITION", message: "Cannot transition from OPEN to OPEN." });
        expect(memoryDatabase.prepare("SELECT GAM_STATUS, GAM_LAST_UPDATED_AT FROM T_GAME_GAM").get()).toEqual({ GAM_STATUS: "OPEN", GAM_LAST_UPDATED_AT: "2026-11-28T10:05:00.000Z" });
        expect(memoryDatabase.prepare("SELECT GPA_BUZZER_SUB FROM T_GAME_PARTICIPANT_GPA ORDER BY GPA_ORDER").pluck().all()).toEqual(["sub-01", null]);
    });
    it.each(["COMPLETED", "IN_ERROR"])("answers 422 INVALID_TRANSITION to a game that is %s", async (status) => {
        await createGame(["Alice"]);
        memoryDatabase.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = ?").run(status);

        const response = await startGame(GAME_ID);

        expect(response.statusCode).toBe(422);
        expect(response.json()).toMatchObject({ error: "INVALID_TRANSITION", message: `Cannot transition from ${status} to OPEN.` });
    });
    it("answers 404 NOT_FOUND to a well formed id that is not the id of a game", async () => {
        await createGame(["Alice"]);

        const response = await startGame(OTHER_GAME_ID);

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({ status: 404, error: "NOT_FOUND", message: "The requested game was not found." });
    });
    it("answers 400 INVALID_UUID to an id that is not well formed", async () => {
        const response = await startGame("pas-un-uuid");

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." });
    });
});

describe("US-010/CA-53, CA-54, CA-56 and CA-60 - The start of a game is protected and named, on the assembled server", () => {
    it("answers 401 without a valid token and 403 to a token that is not an administrator's, even for an id that is not well formed, and starts nothing", async () => {
        await createGame(["Alice"]);

        const withoutToken = await startGame(GAME_ID, {});
        const invalid = await startGame("pas-un-uuid", { authorization: `Bearer ${INVALID_TOKEN}` });
        const player = await startGame(GAME_ID, { authorization: "Bearer player" });

        expect([withoutToken.statusCode, invalid.statusCode, player.statusCode]).toEqual([401, 401, 403]);
        expect(player.json()).toEqual({ status: 403, error: "FORBIDDEN", message: "You do not have permission to perform this action." });
        expect(memoryDatabase.prepare("SELECT GAM_STATUS FROM T_GAME_GAM").pluck().get()).toBe("PENDING");
    });
    it.each(["GET", "PUT", "PATCH", "DELETE"] as const)("answers 405 METHOD_NOT_ALLOWED to an administrator's %s on the start, with POST in Allow", async (method) => {
        const response = await server.inject({ method, url: `/api/v1/games/${GAME_ID}/start`, headers: { authorization: "Bearer admin" } });

        expect(response.statusCode).toBe(405);
        expect(response.headers["allow"]).toBe("POST");
        expect(response.json()).toEqual({ status: 405, error: "METHOD_NOT_ALLOWED", message: `HTTP method ${method} is not allowed on this resource.` });
    });
    it("opens the game when the start carries an empty body announced as JSON, as a client that always sends its content type would", async () => {
        await createGame(["Alice"]);

        const response = await server.inject({ method: "POST", url: `/api/v1/games/${GAME_ID}/start`, headers: ADMIN, payload: "" });

        expect(response.statusCode).toBe(200);
    });
});

const COMPLETE = '{"status":"COMPLETED"}';

function patchGame(id: string, payload: string, headers: Record<string, string> = ADMIN) {
    return server.inject({ method: "PATCH", url: `/api/v1/games/${id}`, headers, payload });
}

async function openedGame(): Promise<void> {
    await createGame(["Alice", "Bob"]);
    now = "2026-11-28T10:05:00Z";
    await startGame(GAME_ID);
    now = "2026-11-28T10:30:00Z";
}

describe("US-010/CA-36 - A game is completed by a PATCH of its status, on the assembled server", () => {
    it("answers 200 with the game COMPLETED in the shape of the read, writes the status and the date of the update, and keeps the rest", async () => {
        await openedGame();

        const response = await patchGame(GAME_ID, COMPLETE);

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({
            id: GAME_ID, quiz_id: QUIZ_ID, status: "COMPLETED", created_at: "2026-11-28T10:00:00.000Z", last_updated_at: "2026-11-28T10:30:00.000Z",
            participants: [{ order: 1, name: "Alice" }, { order: 2, name: "Bob" }]
        });
        expect(memoryDatabase.prepare("SELECT GAM_STATUS, GAM_LAST_UPDATED_AT FROM T_GAME_GAM").get()).toEqual({ GAM_STATUS: "COMPLETED", GAM_LAST_UPDATED_AT: "2026-11-28T10:30:00.000Z" });
        expect((await getGame(GAME_ID)).json()).toEqual(response.json());
    });
    it("frees the place of the active game: another game can be created once the first is completed", async () => {
        await openedGame();
        await patchGame(GAME_ID, COMPLETE);
        nextGameId = OTHER_GAME_ID;

        const response = await createGame(["Zoé"]);

        expect(response.statusCode).toBe(201);
    });
});

describe("US-010/CA-25 to CA-29 and CA-42 - A transition the machine does not have is refused with 422 and leaves the game as it is, on the assembled server", () => {
    it.each(["PENDING", "COMPLETED", "IN_ERROR", "QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED", "QUESTION_CLOSED"])("answers 422 INVALID_TRANSITION to the completion of a %s game", async (status) => {
        await createGame(["Alice"]);
        memoryDatabase.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = ?").run(status);

        const response = await patchGame(GAME_ID, COMPLETE);

        expect(response.statusCode).toBe(422);
        expect(response.json()).toEqual({ status: 422, error: "INVALID_TRANSITION", message: `Cannot transition from ${status} to COMPLETED.` });
        expect(memoryDatabase.prepare("SELECT GAM_STATUS, GAM_LAST_UPDATED_AT FROM T_GAME_GAM").get()).toEqual({ GAM_STATUS: status, GAM_LAST_UPDATED_AT: null });
    });
    it.each([["PENDING", "OPEN"], ["OPEN", "OPEN"], ["OPEN", "IN_ERROR"]])("answers 422 INVALID_TRANSITION to a %s game moved to %s, which only the server does or does not at all", async (status, target) => {
        await createGame(["Alice"]);
        memoryDatabase.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = ?").run(status);

        const response = await patchGame(GAME_ID, JSON.stringify({ status: target }));

        expect(response.statusCode).toBe(422);
        expect(response.json()).toMatchObject({ error: "INVALID_TRANSITION" });
        expect(memoryDatabase.prepare("SELECT GAM_STATUS FROM T_GAME_GAM").pluck().get()).toBe(status);
    });
});

describe("US-010/CA-43 amended - A PATCH knows quiz_id, status and participants, and refuses any other field, on the assembled server", () => {
    it("answers 400 UNKNOWN_FIELDS to a field other than the three, and changes nothing", async () => {
        await openedGame();

        const response = await patchGame(GAME_ID, '{"status":"COMPLETED","participants":[{"order":1,"name":"Zoé"}],"extra":true}');

        expect(response.json()).toEqual({ status: 400, error: "UNKNOWN_FIELDS", message: "Unknown field(s): extra." });
        expect(memoryDatabase.prepare("SELECT GAM_STATUS FROM T_GAME_GAM").pluck().get()).toBe("OPEN");
    });
    it("hands the service the participants and the quiz id: an OPEN game is completed given its quiz, and keeps its participants against a new name", async () => {
        await openedGame();

        const renamed = await patchGame(GAME_ID, '{"participants":[{"order":1,"name":"Zoé"}]}');
        const completed = await patchGame(GAME_ID, `{"status":"COMPLETED","quiz_id":"${QUIZ_ID}"}`);

        expect(renamed.json()).toEqual({ status: 409, error: "GAME_ALREADY_STARTED", message: "Participants cannot be changed once the game has started." });
        expect([completed.statusCode, completed.json<{ status: string }>().status]).toEqual([200, "COMPLETED"]);
        expect(memoryDatabase.prepare("SELECT GPA_NAME FROM T_GAME_PARTICIPANT_GPA ORDER BY GPA_ORDER").pluck().all()).toEqual(["Alice", "Bob"]);
    });
});

describe("US-010/CA-44 to CA-46 - A PATCH of a game that does not exist, of an id that is not well formed, or without JSON is refused, on the assembled server", () => {
    it("answers 404 NOT_FOUND to a well formed id that is not the id of a game", async () => {
        await createGame(["Alice"]);

        const response = await patchGame(OTHER_GAME_ID, COMPLETE);

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({ status: 404, error: "NOT_FOUND", message: "The requested game was not found." });
    });
    it.each(["pas-un-uuid", "019d9a00-0000-7000-8000-00000000000"])("answers 400 INVALID_UUID to the id %j, before the body is judged", async (id) => {
        const response = await patchGame(id, '{"status":42}');

        expect([response.statusCode, response.json<{ error: string }>().error]).toEqual([400, "INVALID_UUID"]);
    });
    it.each(["text/plain", "application/xml"])("answers the native 415 to the content type %s, and changes nothing", async (contentType) => {
        await openedGame();

        const response = await patchGame(GAME_ID, COMPLETE, { authorization: "Bearer admin", "content-type": contentType });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toMatchObject({ code: "FST_ERR_CTP_INVALID_MEDIA_TYPE", statusCode: 415 });
        expect(memoryDatabase.prepare("SELECT GAM_STATUS FROM T_GAME_GAM").pluck().get()).toBe("OPEN");
    });
});

describe("US-010/CA-53 and CA-54 - Updating a game is protected, before the content type and the id are judged, on the assembled server", () => {
    it("answers 401 without a valid token and 403 to a token that is not an administrator's, even for an id that is not well formed, and changes nothing", async () => {
        await openedGame();

        const withoutToken = await server.inject({ method: "PATCH", url: `/api/v1/games/${GAME_ID}` });
        const invalid = await patchGame("pas-un-uuid", COMPLETE, { authorization: `Bearer ${INVALID_TOKEN}`, "content-type": "application/json" });
        const player = await patchGame(GAME_ID, COMPLETE, { authorization: "Bearer player", "content-type": "application/json" });

        expect([withoutToken.statusCode, invalid.statusCode, player.statusCode]).toEqual([401, 401, 403]);
        expect(memoryDatabase.prepare("SELECT GAM_STATUS FROM T_GAME_GAM").pluck().get()).toBe("OPEN");
    });
});

function putGame(id: string, body: unknown, headers: Record<string, string> = ADMIN) {
    return server.inject({ method: "PUT", url: `/api/v1/games/${id}`, headers, payload: typeof body === "string" ? body : JSON.stringify(body) });
}

// What a PUT may write: the status and the last update date of the game, the name and the buzzer of each participant, in their order.
function storedGame(): unknown {
    return {
        game: memoryDatabase.prepare("SELECT GAM_QUIZ_ID, GAM_STATUS, GAM_LAST_UPDATED_AT FROM T_GAME_GAM").all(),
        participants: memoryDatabase.prepare("SELECT GPA_ORDER, GPA_NAME, GPA_BUZZER_SUB FROM T_GAME_PARTICIPANT_GPA ORDER BY GPA_ORDER").all()
    };
}

// A game of Alice and Bob, OPEN since 10:05 with the buzzer of Alice assigned; the clock reads 10:30.
async function openedGameWithBuzzer(): Promise<void> {
    await createGame(["Alice", "Bob"]);
    connectBuzzer("sub-01", "quiz_buzzer_01");
    now = "2026-11-28T10:05:00Z";
    await startGame(GAME_ID);
    now = "2026-11-28T10:30:00Z";
}

describe("US-010/CA-22 and CA-30 - The participants of a PENDING game are replaced by a PUT, on the assembled server", () => {
    it("answers 200 with the new list in its order, in the shape of the read, and writes it with the date of the update, the game staying PENDING", async () => {
        await createGame(["Alice", "Bob", "Charlie"]);
        now = "2026-11-28T10:20:00Z";

        const response = await putGame(GAME_ID, { participants: ["Zoé", "Alice"] });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({
            id: GAME_ID, quiz_id: QUIZ_ID, status: "PENDING", created_at: "2026-11-28T10:00:00.000Z", last_updated_at: "2026-11-28T10:20:00.000Z",
            participants: [{ order: 1, name: "Zoé" }, { order: 2, name: "Alice" }]
        });
        expect(storedGame()).toEqual({
            game: [{ GAM_QUIZ_ID: QUIZ_ID, GAM_STATUS: "PENDING", GAM_LAST_UPDATED_AT: "2026-11-28T10:20:00.000Z" }],
            participants: [{ GPA_ORDER: 1, GPA_NAME: "Zoé", GPA_BUZZER_SUB: null }, { GPA_ORDER: 2, GPA_NAME: "Alice", GPA_BUZZER_SUB: null }]
        });
        expect((await getGame(GAME_ID)).json()).toEqual(response.json());
    });
    it("starts the game with the new list: the buzzers are assigned to the new participants in their order", async () => {
        await createGame(["Alice"]);
        await putGame(GAME_ID, { quiz_id: QUIZ_ID, participants: ["Zoé", "Yann"] });
        connectBuzzer("sub-01", "quiz_buzzer_01");

        const response = await startGame(GAME_ID);

        expect(response.json<{ participants: object[] }>().participants).toEqual([{ order: 1, name: "Zoé", buzzer_username: "quiz_buzzer_01" }, { order: 2, name: "Yann", buzzer_username: null }]);
    });
});

// The game of openedGameWithBuzzer completed at 10:30, its participants and their buzzers kept.
const COMPLETED_WITH_BUZZER = {
    game: [{ GAM_QUIZ_ID: QUIZ_ID, GAM_STATUS: "COMPLETED", GAM_LAST_UPDATED_AT: "2026-11-28T10:30:00.000Z" }],
    participants: [{ GPA_ORDER: 1, GPA_NAME: "Alice", GPA_BUZZER_SUB: "sub-01" }, { GPA_ORDER: 2, GPA_NAME: "Bob", GPA_BUZZER_SUB: null }]
};

describe("US-010/CA-23 - An OPEN game is completed by a PUT given its own participants, on the assembled server", () => {
    it("answers 200 with the game COMPLETED, writes the status and the date, and keeps the participants and their buzzers", async () => {
        await openedGameWithBuzzer();

        const response = await putGame(GAME_ID, { status: "COMPLETED", participants: ["Alice", "Bob"] });

        expect([response.statusCode, response.json()]).toEqual([200, (await getGame(GAME_ID)).json()]);
        expect(response.json()).toMatchObject({ status: "COMPLETED", last_updated_at: "2026-11-28T10:30:00.000Z", participants: [{ order: 1, name: "Alice" }, { order: 2, name: "Bob" }] });
        expect(storedGame()).toEqual(COMPLETED_WITH_BUZZER);
    });
    it("frees the place of the active game when it completes it by its status alone", async () => {
        await openedGameWithBuzzer();
        await putGame(GAME_ID, { status: "COMPLETED" });
        nextGameId = OTHER_GAME_ID;

        expect((await createGame(["Zoé"])).statusCode).toBe(201);
    });
});

describe("US-010/CA-22 amended (decision #223) - A started game keeps its participants, on the assembled server", () => {
    it.each([
        ["another name", ["Alice", "Zoé"]], ["another order", ["Bob", "Alice"]], ["a name more", ["Alice", "Bob", "Zoé"]], ["with the status COMPLETED", ["Zoé"], "COMPLETED"]
    ])("answers 409 GAME_ALREADY_STARTED to a list with %s, and writes nothing", async (_label, participants, status?: string) => {
        await openedGameWithBuzzer();
        const before = storedGame();

        const response = await putGame(GAME_ID, { status, participants });

        expect(response.statusCode).toBe(409);
        expect(response.json()).toEqual({ status: 409, error: "GAME_ALREADY_STARTED", message: "Participants cannot be changed once the game has started." });
        expect(storedGame()).toEqual(before);
    });
    it("answers 200 with the game as it is to its own list alone, and writes nothing, not even the date", async () => {
        await openedGameWithBuzzer();
        const before = storedGame();

        const response = await putGame(GAME_ID, { participants: ["Alice", "Bob"] });

        expect([response.statusCode, response.json<{ last_updated_at: string }>().last_updated_at]).toEqual([200, "2026-11-28T10:05:00.000Z"]);
        expect(storedGame()).toEqual(before);
    });
});

describe("US-010/CA-24 - The quiz of a game cannot be changed by a PUT, on the assembled server", () => {
    it("answers 400 IMMUTABLE_FIELD to another quiz id, even one of an existing quiz, and writes nothing", async () => {
        await createGame(["Alice"]);
        memoryDatabase.prepare("INSERT INTO T_QUIZ_QUZ (QUZ_ID, QUZ_NAME, QUZ_CREATED_AT) VALUES (?, ?, ?)").run("019d6cdd-30db-7437-ac57-5826c0695333", "Histoire", "2026-11-28T08:00:00.000Z");
        const before = storedGame();

        const response = await putGame(GAME_ID, { quiz_id: "019d6cdd-30db-7437-ac57-5826c0695333", participants: ["Zoé"] });

        expect(response.json()).toEqual({ status: 400, error: "IMMUTABLE_FIELD", message: "quiz_id cannot be changed after creation." });
        expect(storedGame()).toEqual(before);
    });
    it("answers 400 IMMUTABLE_FIELD to a quiz id that is not well formed, as to any id that is not that of the game, and writes nothing", async () => {
        await createGame(["Alice"]);
        const before = storedGame();

        const response = await putGame(GAME_ID, { quiz_id: "pas-un-uuid", participants: ["Zoé"] });

        expect(response.json()).toEqual({ status: 400, error: "IMMUTABLE_FIELD", message: "quiz_id cannot be changed after creation." });
        expect(storedGame()).toEqual(before);
    });
});

describe("US-010/CA-25 to CA-29 and decision #223 - A PUT asking for a transition the machine does not have is refused with 422 and writes nothing, on the assembled server", () => {
    it.each([
        ["PENDING", "PENDING"], ["PENDING", "OPEN"], ["PENDING", "COMPLETED"], ["OPEN", "OPEN"], ["OPEN", "IN_ERROR"], ["QUESTION_OPEN", "COMPLETED"], ["COMPLETED", "COMPLETED"], ["IN_ERROR", "COMPLETED"]
    ])("answers 422 INVALID_TRANSITION to a %s game asked to be %s with its own participants", async (status, target) => {
        await createGame(["Alice", "Bob"]);
        memoryDatabase.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = ?").run(status);
        const before = storedGame();

        const response = await putGame(GAME_ID, { status: target, participants: ["Alice", "Bob"] });

        expect(response.json()).toEqual({ status: 422, error: "INVALID_TRANSITION", message: `Cannot transition from ${status} to ${target}.` });
        expect(storedGame()).toEqual(before);
    });
});

describe("US-010/CA-31 and CA-32 - A PUT whose body or list the rules refuse writes nothing, on the assembled server", () => {
    it.each([
        ["no participant", { participants: [] }, "VALIDATION_ERROR", "Game participants must contain 1 to 10 entries."],
        ["a name of 51 characters", { participants: ["A".repeat(51)] }, "VALIDATION_ERROR", "Participant name must be a string of 1 to 50 characters."],
        ["a name twice", { participants: ["Zoé", "Zoé"] }, "VALIDATION_ERROR", 'Participant name "Zoé" is not unique.'],
        ["an unknown field", { participants: ["Zoé"], id: GAME_ID }, "UNKNOWN_FIELDS", "Unknown field(s): id."],
        ["neither status nor participants", { quiz_id: QUIZ_ID }, "VALIDATION_ERROR", "Game status or participants is required."]
    ])("answers 400 to %s", async (_label, body, error, message) => {
        await createGame(["Alice"]);
        const before = storedGame();

        const response = await putGame(GAME_ID, body);

        expect(response.json()).toEqual({ status: 400, error, message });
        expect(storedGame()).toEqual(before);
    });
});

describe("US-010/CA-33 to CA-35 and CA-53, CA-54 - A PUT of a game that does not exist, of a malformed id, without JSON or without the rights is refused, on the assembled server", () => {
    it("answers 404 NOT_FOUND to a well formed id that is not the id of a game", async () => {
        await createGame(["Alice"]);

        expect((await putGame(OTHER_GAME_ID, { participants: ["Zoé"] })).json()).toEqual({ status: 404, error: "NOT_FOUND", message: "The requested game was not found." });
    });
    it("answers 400 INVALID_UUID to an id that is not well formed, before the body is judged", async () => {
        expect((await putGame("pas-un-uuid", "null")).json()).toEqual({ status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." });
    });
    it("answers the native 415 to a body that is not JSON, 401 without a valid token and 403 to a player, and writes nothing", async () => {
        await createGame(["Alice"]);
        const before = storedGame();

        const notJson = await putGame(GAME_ID, { participants: ["Zoé"] }, { authorization: "Bearer admin", "content-type": "text/plain" });
        const invalid = await putGame(GAME_ID, { participants: ["Zoé"] }, { authorization: `Bearer ${INVALID_TOKEN}`, "content-type": "application/json" });
        const player = await putGame(GAME_ID, { participants: ["Zoé"] }, { authorization: "Bearer player", "content-type": "application/json" });

        expect([notJson.statusCode, invalid.statusCode, player.statusCode]).toEqual([415, 401, 403]);
        expect(storedGame()).toEqual(before);
    });
});

describe("US-010/CA-37 - The participants of a PENDING game are renamed by a PATCH, on the assembled server", () => {
    it("answers 200 with the participant renamed, in the shape of the read, and writes its name and the date of the update only", async () => {
        await createGame(["Alice", "Bob", "Charlie"]);
        now = "2026-11-28T10:20:00Z";

        const response = await patchGame(GAME_ID, '{"participants":[{"order":2,"name":"Robert"}]}');

        expect([response.statusCode, response.json()]).toEqual([200, (await getGame(GAME_ID)).json()]);
        expect(response.json()).toMatchObject({ status: "PENDING", last_updated_at: "2026-11-28T10:20:00.000Z", participants: [{ order: 1, name: "Alice" }, { order: 2, name: "Robert" }, { order: 3, name: "Charlie" }] });
        expect(storedGame()).toEqual({
            game: [{ GAM_QUIZ_ID: QUIZ_ID, GAM_STATUS: "PENDING", GAM_LAST_UPDATED_AT: "2026-11-28T10:20:00.000Z" }],
            participants: [{ GPA_ORDER: 1, GPA_NAME: "Alice", GPA_BUZZER_SUB: null }, { GPA_ORDER: 2, GPA_NAME: "Robert", GPA_BUZZER_SUB: null }, { GPA_ORDER: 3, GPA_NAME: "Charlie", GPA_BUZZER_SUB: null }]
        });
    });
    it("exchanges the names of two participants in one PATCH, the quiz of the game given", async () => {
        await createGame(["Alice", "Bob"]);

        const response = await patchGame(GAME_ID, `{"quiz_id":"${QUIZ_ID}","participants":[{"order":2,"name":"Alice"},{"order":1,"name":"Bob"}]}`);

        expect(response.json<{ participants: object[] }>().participants).toEqual([{ order: 1, name: "Bob" }, { order: 2, name: "Alice" }]);
        expect(memoryDatabase.prepare("SELECT GPA_NAME FROM T_GAME_PARTICIPANT_GPA ORDER BY GPA_ORDER").pluck().all()).toEqual(["Bob", "Alice"]);
    });
});

describe("US-010/CA-37 to CA-41 - A PATCH of the participants that the rules refuse writes nothing, on the assembled server", () => {
    it.each([
        ["an order the game does not have", [{ order: 3, name: "Zoé" }], 404, "PARTICIPANT_NOT_FOUND", "No participant found at order 3 for this game."],
        ["an order of 11", [{ order: 11, name: "Zoé" }], 400, "VALIDATION_ERROR", "Participant order must be an integer from 1 to 10."],
        ["an empty name", [{ order: 1, name: "" }], 400, "VALIDATION_ERROR", "Participant name must be a string of 1 to 50 characters."],
        ["the name of another participant", [{ order: 1, name: "Bob" }], 400, "VALIDATION_ERROR", 'Participant name "Bob" is not unique.'],
        ["a participant without name", [{ order: 1 }], 400, "VALIDATION_ERROR", "Participant must be an object with an order and a name."],
        ["an order given twice", [{ order: 1, name: "Zoé" }, { order: 1, name: "Yann" }], 400, "VALIDATION_ERROR", "Participant order 1 is not unique."],
        ["no participant", [], 400, "VALIDATION_ERROR", "Game participants must contain at least one entry."]
    ])("answers %s with its refusal", async (_label, participants, status, error, message) => {
        await createGame(["Alice", "Bob"]);
        const before = storedGame();

        const response = await patchGame(GAME_ID, JSON.stringify({ participants }));

        expect(response.json()).toEqual({ status, error, message });
        expect(storedGame()).toEqual(before);
    });
    it("answers 400 IMMUTABLE_FIELD to another quiz id, and writes nothing (CA-41)", async () => {
        await createGame(["Alice"]);
        const before = storedGame();

        const response = await patchGame(GAME_ID, JSON.stringify({ quiz_id: "019d6cdd-30db-7437-ac57-5826c0695333", participants: [{ order: 1, name: "Zoé" }] }));

        expect(response.json()).toEqual({ status: 400, error: "IMMUTABLE_FIELD", message: "quiz_id cannot be changed after creation." });
        expect(storedGame()).toEqual(before);
    });
});

describe("US-010/CA-37 and the choice of the session - A started game keeps the names of its participants against a PATCH, on the assembled server", () => {
    it.each([
        ["a new name", '{"participants":[{"order":1,"name":"Alice"},{"order":2,"name":"Robert"}]}'],
        ["a new name and the status COMPLETED", '{"status":"COMPLETED","participants":[{"order":2,"name":"Robert"}]}']
    ])("answers 409 GAME_ALREADY_STARTED to %s, and writes nothing", async (_label, payload) => {
        await openedGameWithBuzzer();
        const before = storedGame();

        const response = await patchGame(GAME_ID, payload);

        expect(response.json()).toEqual({ status: 409, error: "GAME_ALREADY_STARTED", message: "Participants cannot be changed once the game has started." });
        expect(storedGame()).toEqual(before);
    });
    it("answers 200 with the game as it is to its own names, and writes nothing, not even the date", async () => {
        await openedGameWithBuzzer();
        const before = storedGame();

        const response = await patchGame(GAME_ID, '{"participants":[{"order":2,"name":"Bob"}]}');

        expect([response.statusCode, response.json<{ last_updated_at: string }>().last_updated_at]).toEqual([200, "2026-11-28T10:05:00.000Z"]);
        expect(storedGame()).toEqual(before);
    });
    it("completes an OPEN game given its own names, and keeps the participants and their buzzers", async () => {
        await openedGameWithBuzzer();

        const response = await patchGame(GAME_ID, '{"status":"COMPLETED","participants":[{"order":1,"name":"Alice"}]}');

        expect(response.json()).toMatchObject({ status: "COMPLETED", last_updated_at: "2026-11-28T10:30:00.000Z" });
        expect(storedGame()).toEqual(COMPLETED_WITH_BUZZER);
    });
});

function deleteGame(id: string, headers: Record<string, string> = { authorization: "Bearer admin" }) {
    return server.inject({ method: "DELETE", url: `/api/v1/games/${id}`, headers });
}

describe("US-010/CA-47 and CA-48 - A game is deleted with its participants, on the assembled server", () => {
    it("answers 204 with no body, then no game and no participant is left and the game is not found", async () => {
        await createGame(["Alice", "Bob"]);

        const response = await deleteGame(GAME_ID);

        expect(response.statusCode).toBe(204);
        expect(response.body).toBe("");
        expect(countOf("T_GAME_GAM")).toBe(0);
        expect(countOf("T_GAME_PARTICIPANT_GPA")).toBe(0);
        expect((await getGame(GAME_ID)).statusCode).toBe(404);
    });
});

describe("US-010/CA-49 and CA-50 - A delete of a game that does not exist or of an id that is not well formed is refused, on the assembled server", () => {
    it("answers 404 NOT_FOUND to a well formed id that is not the id of a game, and keeps the game that exists", async () => {
        await createGame(["Alice"]);

        const response = await deleteGame(OTHER_GAME_ID);

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({ status: 404, error: "NOT_FOUND", message: "The requested game was not found." });
        expect(countOf("T_GAME_GAM")).toBe(1);
    });
    it.each(["pas-un-uuid", "019d9a00-0000-7000-8000-00000000000", "%20", ""])("answers 400 INVALID_UUID to the id %j and keeps the game that exists", async (id) => {
        await createGame(["Alice"]);

        const response = await deleteGame(id);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." });
        expect(countOf("T_GAME_GAM")).toBe(1);
    });
});

describe("US-010/CA-47 - A game is deleted whatever its status, on the assembled server", () => {
    it.each(["PENDING", "OPEN", "QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED", "QUESTION_CLOSED", "COMPLETED", "IN_ERROR"])("answers 204 to the deletion of a game %s and leaves no game", async (status) => {
        await createGame(["Alice", "Bob"]);
        memoryDatabase.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = ?").run(status);

        const response = await deleteGame(GAME_ID);

        expect(response.statusCode).toBe(204);
        expect(countOf("T_GAME_GAM")).toBe(0);
        expect(countOf("T_GAME_PARTICIPANT_GPA")).toBe(0);
    });
    it("lets a game be created again once the active game is deleted, and keeps the other games", async () => {
        await createGame(["Alice"]);
        memoryDatabase.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'COMPLETED'").run();
        nextGameId = OTHER_GAME_ID;
        await createGame(["Bob"]);

        await deleteGame(OTHER_GAME_ID);
        nextGameId = "019d9a00-0000-7000-8000-000000000003";
        const created = await createGame(["Carol"]);

        expect(created.statusCode).toBe(201);
        expect(memoryDatabase.prepare("SELECT GAM_ID FROM T_GAME_GAM ORDER BY GAM_ID").pluck().all()).toEqual([GAME_ID, "019d9a00-0000-7000-8000-000000000003"]);
    });
});

describe("US-010/CA-51 - The body and the content type of a delete are ignored, on the assembled server", () => {
    it.each([
        ["a JSON body that holds fields", "application/json", '{"status":"COMPLETED","participants":["Zoé"]}'],
        ["a JSON body that is not JSON", "application/json", "{bad"],
        ["a text body", "text/xml", "<game/>"]
    ])("answers 204 to a deletion with %s and deletes the game", async (_label, contentType, payload) => {
        await createGame(["Alice"]);

        const response = await server.inject({ method: "DELETE", url: `/api/v1/games/${GAME_ID}`, headers: { authorization: "Bearer admin", "content-type": contentType }, payload });

        expect(response.statusCode).toBe(204);
        expect(countOf("T_GAME_GAM")).toBe(0);
    });
});

describe("US-010/CA-53 and CA-54 - Deleting a game is protected, before the id is judged, on the assembled server", () => {
    it("answers 401 without a valid token and 403 to a token that is not an administrator's, even for an id that is not well formed, and deletes nothing", async () => {
        await createGame(["Alice"]);

        const withoutToken = await deleteGame(GAME_ID, {});
        const invalid = await deleteGame("pas-un-uuid", { authorization: `Bearer ${INVALID_TOKEN}` });
        const player = await deleteGame("pas-un-uuid", { authorization: "Bearer player" });

        expect([withoutToken.statusCode, invalid.statusCode, player.statusCode]).toEqual([401, 401, 403]);
        expect(player.json()).toEqual({ status: 403, error: "FORBIDDEN", message: "You do not have permission to perform this action." });
        expect(countOf("T_GAME_GAM")).toBe(1);
    });
});

const QUESTION_ID = "019d6cdd-0000-7000-8000-000000000001";
const SPEED_QUESTION_ID = "019d6cdd-0000-7000-8000-000000000002";
const NO_WINNER_QUESTION_ID = "019d6cdd-0000-7000-8000-000000000003";

function getResults(id: string, headers: Record<string, string> = { authorization: "Bearer admin" }) {
    return server.inject({ method: "GET", url: `/api/v1/games/${id}/results`, headers });
}

// A COMPLETED game of three participants on a quiz of an MCQ, a SPEED question with a winner and a SPEED question with none, written as the game leaves them.
function completeGameWithAnswers(): void {
    new SqliteThemeRepository(memoryDatabase).insert({ id: "019d6cdd-0000-7000-8000-0000000000a1", name: "Géographie", created_at: "2026-11-28T08:00:00.000Z", last_updated_at: null });
    [QUESTION_ID, SPEED_QUESTION_ID, NO_WINNER_QUESTION_ID].forEach((id, position) => new SqliteQuestionRepository(memoryDatabase).insert({
        id: questionIdOf(id), type: "MCQ", theme_id: "019d6cdd-0000-7000-8000-0000000000a1", title: `Question number ${position}`, choices: ["Paris", "Lyon", "Marseille", "Toulouse"], correct_answer: "Paris",
        level: 1, time_limit: 30, points: 10, image_path: null, audio_path: null, created_at: "2026-11-28T08:00:00.000Z", last_updated_at: null
    }));
    [QUESTION_ID, SPEED_QUESTION_ID, NO_WINNER_QUESTION_ID].forEach((id, position) => memoryDatabase.prepare("INSERT INTO T_QUIZ_QUESTION_QQN (QQN_QUIZ_ID, QQN_QUESTION_ID, QQN_ORDER) VALUES (?, ?, ?)").run(QUIZ_ID, id, position));
    memoryDatabase.prepare("INSERT INTO T_GAME_GAM (GAM_ID, GAM_QUIZ_ID, GAM_STATUS, GAM_CREATED_AT) VALUES (?, ?, 'COMPLETED', ?)").run(GAME_ID, QUIZ_ID, "2026-11-28T10:00:00.000Z");
    ["Alice", "Bob", "Charlie"].forEach((name, index) => memoryDatabase.prepare("INSERT INTO T_GAME_PARTICIPANT_GPA (GPA_GAME_ID, GPA_NAME, GPA_ORDER) VALUES (?, ?, ?)").run(GAME_ID, name, index + 1));
    const insert = memoryDatabase.prepare(`INSERT INTO T_GAME_ANSWER_GAA (GAA_ID, GAA_GAME_ID, GAA_QUESTION_ID, GAA_PARTICIPANT_ORDER, GAA_ANSWER, GAA_TIME_MS, GAA_POINTS_EARNED, GAA_CUMULATIVE_SCORE,
        GAA_CREATED_AT) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    [["a1", QUESTION_ID, 1, "A", 3200, 10, 10], ["a2", QUESTION_ID, 2, "B", 5000, 0, 0], ["a3", QUESTION_ID, 3, "A", 4100, 10, 10], ["a4", SPEED_QUESTION_ID, 3, "SPEED_WIN", 2800, 10, 20]]
        .forEach(([id, question, order, answer, time, points, cumulative]) => insert.run(`019d9a00-0000-7000-8000-0000000000${id}`, GAME_ID, question, order, answer, time, points, cumulative, "2026-11-28T10:05:00.000Z"));
}

describe("US-013/CA-1 to CA-6 and CA-10 - The results of a game are read from the answers saved, on the assembled server", () => {
    it("answers 200 with the game, the final ranking and the detail of every question of the quiz, a SPEED question without winner having no answer", async () => {
        completeGameWithAnswers();

        const response = await getResults(GAME_ID);

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({
            game_id: GAME_ID, quiz_id: QUIZ_ID, status: "COMPLETED",
            ranking: [
                { rank: 1, order: 3, name: "Charlie", score: 20, total_time_ms: 6900 }, { rank: 2, order: 1, name: "Alice", score: 10, total_time_ms: 3200 },
                { rank: 3, order: 2, name: "Bob", score: 0, total_time_ms: 5000 }
            ],
            questions: [
                {
                    question_id: QUESTION_ID, answers: [
                        { participant_order: 1, answer: "A", time_ms: 3200, points_earned: 10, cumulative_score: 10 },
                        { participant_order: 2, answer: "B", time_ms: 5000, points_earned: 0, cumulative_score: 0 },
                        { participant_order: 3, answer: "A", time_ms: 4100, points_earned: 10, cumulative_score: 10 }
                    ]
                },
                { question_id: SPEED_QUESTION_ID, answers: [{ participant_order: 3, answer: "SPEED_WIN", time_ms: 2800, points_earned: 10, cumulative_score: 20 }] },
                { question_id: NO_WINNER_QUESTION_ID, answers: [] }
            ]
        });
    });
    it("answers 200 with every participant at score 0 and no question for a COMPLETED game on a quiz without question", async () => {
        memoryDatabase.prepare("INSERT INTO T_GAME_GAM (GAM_ID, GAM_QUIZ_ID, GAM_STATUS, GAM_CREATED_AT) VALUES (?, ?, 'COMPLETED', ?)").run(GAME_ID, QUIZ_ID, "2026-11-28T10:00:00.000Z");
        memoryDatabase.prepare("INSERT INTO T_GAME_PARTICIPANT_GPA (GPA_GAME_ID, GPA_NAME, GPA_ORDER) VALUES (?, ?, ?)").run(GAME_ID, "Alice", 1);

        const response = await getResults(GAME_ID);

        expect(response.statusCode).toBe(200);
        expect(response.json()).toMatchObject({ ranking: [{ rank: 1, order: 1, name: "Alice", score: 0, total_time_ms: 0 }], questions: [] });
    });
});

describe("US-013/CA-7 to CA-9 - The results of a game that is not completed, unknown or malformed are refused, on the assembled server", () => {
    it("answers 409 GAME_NOT_COMPLETED to a game that is not COMPLETED", async () => {
        await createGame(["Alice"]);

        const response = await getResults(GAME_ID);

        expect(response.statusCode).toBe(409);
        expect(response.json()).toEqual({ status: 409, error: "GAME_NOT_COMPLETED", message: "Results are only available for games that are completed or in error." });
    });
    it("answers 404 NOT_FOUND to an unknown game and 400 INVALID_UUID to a malformed id", async () => {
        const unknown = await getResults("018e4f5a-0000-7000-8000-000000000000");
        const malformed = await getResults("not-a-uuid");

        expect([unknown.statusCode, malformed.statusCode]).toEqual([404, 400]);
        expect(unknown.json()).toEqual({ status: 404, error: "NOT_FOUND", message: "The requested game was not found." });
        expect(malformed.json()).toEqual({ status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." });
    });
});

describe("US-013/CA-11 and CA-12 - Only an administrator with a valid token reads the results, on the assembled server", () => {
    it("answers 401 to a missing or invalid token and 403 to a player", async () => {
        const withoutToken = await getResults(GAME_ID, {});
        const invalid = await getResults(GAME_ID, { authorization: `Bearer ${INVALID_TOKEN}` });
        const player = await getResults(GAME_ID, { authorization: "Bearer player" });

        expect([withoutToken.statusCode, invalid.statusCode, player.statusCode]).toEqual([401, 401, 403]);
    });
});
