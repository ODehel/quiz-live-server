import { INTERNAL_ERROR_BODY } from "../test-support/internal-error-body";
import Fastify, { FastifyInstance, LightMyRequestResponse } from "fastify";
import { beforeEach, describe, expect, it, Mock, vi } from "vitest";
import gameRoute from "./game-route";
import { GameService } from "./game-service.interface";
import { GameResults } from "./game-results.interface";
import { GameNotCompletedError } from "./game-not-completed-error";
import { GameResultsService } from "./game-results-service.interface";
import { Game } from "./game.interface";
import { StartedGame } from "./started-game.interface";
import { TokenValidator } from "../authentication/token-validator.interface";
import { TokenDecoder } from "../authentication/token-decoder.interface";
import { UserRole } from "../users/user-role";
import authenticationMiddleware from "../authentication/authentication-middleware";
import { ValidationError } from "../common/validation-error";
import { InvalidUuidError } from "../common/invalid-uuid-error";
import { QuizNotFoundError } from "./quiz-not-found-error";
import { ActiveGameExistsError } from "./active-game-exists-error";
import { InvalidTransitionError } from "./invalid-transition-error";
import { ImmutableFieldError } from "./immutable-field-error";
import { GameAlreadyStartedError } from "./game-already-started-error";
import { ParticipantNotFoundError } from "./participant-not-found-error";
import { NotFoundError } from "../common/not-found-error";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { IGNORED_REQUEST_BODIES } from "../test-support/ignored-request-bodies";
import { gameIdOf } from "./game-id";
import { quizIdOf } from "../quizzes/quiz-id";

const QUIZ_ID = quizIdOf("019d6cdd-30db-7437-ac57-5826c0695222");
const CREATED: Game = {
    id: gameIdOf("019d9a00-0000-7000-8000-000000000001"), quiz_id: QUIZ_ID, status: "PENDING", created_at: "2026-11-28T10:00:00.000Z", last_updated_at: null,
    participants: [{ order: 1, name: "Alice" }, { order: 2, name: "Bob" }]
};
const STARTED: StartedGame = {
    id: CREATED.id, quiz_id: QUIZ_ID, status: "OPEN", created_at: "2026-11-28T10:00:00.000Z", last_updated_at: "2026-11-28T10:05:00.000Z",
    participants: [{ order: 1, name: "Alice", buzzer_username: "quiz_buzzer_03" }, { order: 2, name: "Bob", buzzer_username: null }]
};
const VALID_PAYLOAD = JSON.stringify({ quiz_id: QUIZ_ID, participants: ["Alice", "Bob"] });

let app: FastifyInstance;
let gameService: GameService;
let gameResultsService: GameResultsService;
let tokenValidator: TokenValidator;
let tokenDecoder: TokenDecoder;

beforeEach(() => {
    gameService = { createGame: vi.fn().mockReturnValue(CREATED), getGameById: vi.fn(), startGame: vi.fn(), updateGame: vi.fn(), patchGame: vi.fn(), deleteGame: vi.fn(), getAll: vi.fn() };
    gameResultsService = { getResults: vi.fn() };
    tokenValidator = { validateToken: vi.fn().mockReturnValue(true), inspectToken: vi.fn() };
    tokenDecoder = { decode: vi.fn().mockReturnValue({ role: UserRole.ADMIN }) };
    app = Fastify();
    app.register(gameRoute, { gameService, gameResultsService, uuidValidator: new UuidFormatValidator(), tokenValidator, tokenDecoder, middleware: async () => { } });
});

function postGame(payload: string): Promise<LightMyRequestResponse> {
    return app.inject({ method: "POST", url: "/api/v1/games", headers: { "content-type": "application/json" }, payload });
}

async function expectRefusal(payload: string, body: { status: number, error: string, message: string }) {
    const response = await postGame(payload);

    expect(response.statusCode).toBe(body.status);
    expect(response.json()).toEqual(body);
    expect(gameService.createGame).not.toHaveBeenCalled();
}

describe("US-010/CA-1 - Create a game", () => {
    it("should answer 201 with the game created by the service", async () => {
        const response = await postGame(VALID_PAYLOAD);

        expect(response.statusCode).toBe(201);
        expect(response.json()).toEqual(CREATED);
    });
    it("should hand the quiz id and the participants of the body to the service", async () => {
        await postGame(VALID_PAYLOAD);

        expect(gameService.createGame).toHaveBeenCalledExactlyOnceWith({ quiz_id: QUIZ_ID, participants: ["Alice", "Bob"] });
    });
});

describe("US-010/CA-5 to CA-9a - The refusals of the service are answered with their code", () => {
    it.each([
        ["a validation error", new ValidationError("Game participants is wrong."), 400, { status: 400, error: "VALIDATION_ERROR", message: "Game participants is wrong." }],
        ["a malformed id", new InvalidUuidError(), 400, { status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." }],
        ["an unknown quiz", new QuizNotFoundError(), 404, { status: 404, error: "QUIZ_NOT_FOUND", message: "The requested quiz was not found." }],
        ["an active game", new ActiveGameExistsError(), 409, { status: 409, error: "ACTIVE_GAME_EXISTS", message: "A game is already active. Delete it before creating a new one." }]
    ])("should answer %s with its status and its standard body", async (_label, error, status, body) => {
        vi.mocked(gameService.createGame).mockImplementation(() => { throw error; });

        const response = await postGame(VALID_PAYLOAD);

        expect(response.statusCode).toBe(status);
        expect(response.json()).toEqual(body);
    });
});

describe("US-010/CA-57 - An unexpected error is answered with the standard 500 and logged", () => {
    let logged: string[];

    beforeEach(() => {
        logged = [];
        app = Fastify({ logger: { level: "error", stream: { write: (line: string) => { logged.push(line); } } } });
        app.register(gameRoute, { gameService, gameResultsService, uuidValidator: new UuidFormatValidator(), tokenValidator, tokenDecoder, middleware: async () => { } });
    });

    it.each([
        ["POST", () => postGame(VALID_PAYLOAD), () => vi.mocked(gameService.createGame)],
        ["GET", () => getGame(CREATED.id), () => vi.mocked(gameService.getGameById)],
        ["start", () => startGame(CREATED.id), () => vi.mocked(gameService.startGame)],
        ["PATCH", () => patchGame(CREATED.id, COMPLETE_PAYLOAD), () => vi.mocked(gameService.patchGame)],
        ["PUT", () => putGame(CREATED.id, REPLACE_PAYLOAD), () => vi.mocked(gameService.updateGame)],
        ["list", () => app.inject({ method: "GET", url: "/api/v1/games" }), () => vi.mocked(gameService.getAll)]
    ])("should answer the standard body to a %s, without the technical message, and log the technical message at error level", async (_method, ask, serviceCall) => {
        serviceCall().mockImplementation(() => { throw new Error("SQLITE_BUSY: database is locked"); });

        const response = await ask();

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(INTERNAL_ERROR_BODY);
        const logs = logged.map(line => JSON.parse(line) as Record<string, unknown>);
        expect(logs).toContainEqual(expect.objectContaining({ level: 50, err: expect.objectContaining({ message: "SQLITE_BUSY: database is locked" }) as unknown }));
    });
    it("should not log a refusal of the service", async () => {
        vi.mocked(gameService.createGame).mockImplementation(() => { throw new ActiveGameExistsError(); });

        await postGame(VALID_PAYLOAD);

        expect(logged).toEqual([]);
    });
});

describe("US-010/CA-13 - A body that is valid JSON but not an object is refused with INVALID_BODY", () => {
    it.each(["null", "[]", `["${QUIZ_ID}"]`, `"${QUIZ_ID}"`, "42", "true"])("should answer 400 INVALID_BODY for %s without calling the service", async (payload) => {
        await expectRefusal(payload, { status: 400, error: "INVALID_BODY", message: "Request body must be a JSON object." });
    });
});

const QUIZ_ID_NOT_A_STRING = { status: 400, error: "VALIDATION_ERROR", message: "Game quiz_id must be a string." };
const PARTICIPANTS_NOT_AN_ARRAY = { status: 400, error: "VALIDATION_ERROR", message: "Game participants must be an array." };

describe("US-010/CA-5 and CA-8 - A mistyped field is refused with VALIDATION_ERROR before a missing or an unknown one", () => {
    it.each(["42", "true", "0", "false", `["${QUIZ_ID}"]`, `{"first":"${QUIZ_ID}"}`])("should refuse a quiz_id written %s", async (quizId) => {
        await expectRefusal(`{"quiz_id":${quizId},"participants":["Alice"]}`, QUIZ_ID_NOT_A_STRING);
    });
    it.each(["42", "true", "0", "false", '"Alice"', '{"first":"Alice"}'])("should refuse participants written %s", async (participants) => {
        await expectRefusal(`{"quiz_id":"${QUIZ_ID}","participants":${participants}}`, PARTICIPANTS_NOT_AN_ARRAY);
    });
    it.each([
        ["a mistyped quiz_id before mistyped participants", '{"quiz_id":42,"participants":"x"}', QUIZ_ID_NOT_A_STRING],
        ["a mistyped quiz_id before missing participants", '{"quiz_id":42}', QUIZ_ID_NOT_A_STRING],
        ["mistyped participants before a missing quiz_id", '{"participants":"x"}', PARTICIPANTS_NOT_AN_ARRAY],
        ["a mistyped field before an unknown field", '{"quiz_id":42,"extra":true}', QUIZ_ID_NOT_A_STRING]
    ])("should judge %s", async (_label, payload, body) => {
        await expectRefusal(payload, body);
    });
});

const QUIZ_ID_REQUIRED = { status: 400, error: "VALIDATION_ERROR", message: "Game quiz_id is required." };
const PARTICIPANTS_REQUIRED = { status: 400, error: "VALIDATION_ERROR", message: "Game participants is required." };

describe("US-010/CA-14 - A missing or null field is refused with VALIDATION_ERROR before an unknown one", () => {
    it.each(["{}", '{"quiz_id":null}', '{"participants":["Alice"]}', '{"quiz_id":null,"participants":["Alice"]}', '{"extra":true}'])("should refuse %s for its quiz_id", async (payload) => {
        await expectRefusal(payload, QUIZ_ID_REQUIRED);
    });
    it.each([`{"quiz_id":"${QUIZ_ID}"}`, `{"quiz_id":"${QUIZ_ID}","participants":null}`, `{"quiz_id":"${QUIZ_ID}","extra":true}`])("should refuse %s for its participants", async (payload) => {
        await expectRefusal(payload, PARTICIPANTS_REQUIRED);
    });
});

describe("US-010/CA-11 - A body that holds a field other than quiz_id and participants is refused with UNKNOWN_FIELDS", () => {
    const withExtra = (extra: Record<string, unknown>) => JSON.stringify({ quiz_id: QUIZ_ID, participants: ["Alice"], ...extra });

    it("should name the unknown field", async () => {
        await expectRefusal(withExtra({ status: "OPEN" }), { status: 400, error: "UNKNOWN_FIELDS", message: "Unknown field(s): status." });
    });
    it("should name every unknown field, in the order of the body", async () => {
        await expectRefusal(withExtra({ omega: 1, beta: 2 }), { status: 400, error: "UNKNOWN_FIELDS", message: "Unknown field(s): omega, beta." });
    });
    it("should refuse an id, which the creation generates, and judge an unknown field before the form of the quiz id", async () => {
        await expectRefusal(JSON.stringify({ id: CREATED.id, quiz_id: "pas-un-uuid", participants: ["Alice"] }), { status: 400, error: "UNKNOWN_FIELDS", message: "Unknown field(s): id." });
    });
});

const UNSUPPORTED_MEDIA_TYPE = { code: "FST_ERR_CTP_INVALID_MEDIA_TYPE", error: "Unsupported Media Type", message: "Unsupported Media Type", statusCode: 415 };

describe("US-010/CA-12 - A creation whose content type is not application/json in utf-8 is refused with 415", () => {
    it.each(["text/plain", "application/xml", "application/x-www-form-urlencoded", "application/json; charset=latin1"])("should answer the native 415 to the content type %s", async (contentType) => {
        const response = await app.inject({ method: "POST", url: "/api/v1/games", headers: { "content-type": contentType }, payload: VALID_PAYLOAD });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(UNSUPPORTED_MEDIA_TYPE);
        expect(gameService.createGame).not.toHaveBeenCalled();
    });
    it("should answer the native 415 to a creation without content type and without body", async () => {
        const response = await app.inject({ method: "POST", url: "/api/v1/games" });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(UNSUPPORTED_MEDIA_TYPE);
    });
    it.each(["application/json", "application/json; charset=utf-8"])("should accept the content type %s", async (contentType) => {
        const response = await app.inject({ method: "POST", url: "/api/v1/games", headers: { "content-type": contentType }, payload: VALID_PAYLOAD });

        expect(response.statusCode).toBe(201);
    });
});

describe("US-010/CA-53 and CA-54 - Only an administrator with a valid token creates a game, whatever the content type", () => {
    const UNAUTHORIZED = { status: 401, error: "UNAUTHORIZED", message: "Authentication token is missing or invalid." };
    const FORBIDDEN = { status: 403, error: "FORBIDDEN", message: "You do not have permission to perform this action." };
    const CONTENT_TYPES = [{}, { "content-type": "application/json" }];

    beforeEach(() => {
        app = Fastify();
        app.register(gameRoute, { gameService, gameResultsService, uuidValidator: new UuidFormatValidator(), tokenValidator, tokenDecoder, middleware: authenticationMiddleware });
    });

    it.each([
        ["without token", {}],
        ["with a token that is not valid", { authorization: "Bearer invalid" }]
    ])("should answer 401 to a creation %s, without content type as with it", async (_label, credentials) => {
        vi.mocked(tokenValidator.validateToken).mockReturnValue(false);

        for (const contentType of CONTENT_TYPES) {
            const response = await app.inject({ method: "POST", url: "/api/v1/games", headers: { ...credentials, ...contentType }, payload: VALID_PAYLOAD });

            expect(response.statusCode).toBe(401);
            expect(response.json()).toEqual(UNAUTHORIZED);
        }
        expect(gameService.createGame).not.toHaveBeenCalled();
    });
    it("should answer 403 to a creation by a user who is not an administrator, without content type as with it", async () => {
        vi.mocked(tokenDecoder.decode).mockReturnValue({ role: UserRole.PLAYER });

        for (const contentType of CONTENT_TYPES) {
            const response = await app.inject({ method: "POST", url: "/api/v1/games", headers: { authorization: "Bearer player", ...contentType }, payload: VALID_PAYLOAD });

            expect(response.statusCode).toBe(403);
            expect(response.json()).toEqual(FORBIDDEN);
        }
        expect(gameService.createGame).not.toHaveBeenCalled();
    });
    it("should create the game for an administrator", async () => {
        const response = await app.inject({ method: "POST", url: "/api/v1/games", headers: { authorization: "Bearer admin", "content-type": "application/json" }, payload: VALID_PAYLOAD });

        expect(response.statusCode).toBe(201);
    });
});

function getGame(id: string): Promise<LightMyRequestResponse> {
    return app.inject({ method: "GET", url: `/api/v1/games/${id}` });
}

describe("US-010/CA-19 - GET /api/v1/games/:id answers the game", () => {
    it("should answer 200 with the game of the service, asked for the id of the path", async () => {
        vi.mocked(gameService.getGameById).mockReturnValue(CREATED);

        const response = await getGame(CREATED.id);

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(CREATED);
        expect(gameService.getGameById).toHaveBeenCalledExactlyOnceWith(CREATED.id);
    });
});

describe.each([
    ["GET /api/v1/games/:id", "CA-20 and CA-21", () => getGame(CREATED.id), () => vi.mocked(gameService.getGameById)],
    ["POST /api/v1/games/:id/start", "CA-63 and CA-64", () => startGame(CREATED.id), () => vi.mocked(gameService.startGame)],
    ["DELETE /api/v1/games/:id", "CA-49 and CA-50", () => deleteGame(CREATED.id), () => vi.mocked(gameService.deleteGame)]
])("US-010/%s - %s - answers the refusals of the service with their code", (_route, _criteria, ask, serviceCall) => {
    it.each([
        ["a malformed id", new InvalidUuidError(), 400, { status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." }],
        ["an unknown game", new NotFoundError(), 404, { status: 404, error: "NOT_FOUND", message: "The requested game was not found." }]
    ])("should answer %s with its status and its standard body", async (_label, error, _status, body) => {
        await expectServiceRefusalAnswered(serviceCall(), ask, error, body);
    });
});

// The service refuses with the error, and the route answers the body of the refusal with its status.
async function expectServiceRefusalAnswered(serviceCall: Mock<(...args: never[]) => unknown>, ask: () => Promise<LightMyRequestResponse>, error: Error, body: { status: number, error: string, message: string }) {
    serviceCall.mockImplementation(() => { throw error; });

    const response = await ask();

    expect([response.statusCode, response.json()]).toEqual([body.status, body]);
}

function startGame(id: string, init: { headers?: Record<string, string>, payload?: string } = {}): Promise<LightMyRequestResponse> {
    return app.inject({ method: "POST", url: `/api/v1/games/${id}/start`, ...init });
}

describe("US-010/CA-59 and CA-68 - POST /api/v1/games/:id/start answers the game opened", () => {
    it("should answer 200 with the game the service started, buzzer usernames included, for the id of the path", async () => {
        vi.mocked(gameService.startGame).mockReturnValue(STARTED);

        const response = await startGame(CREATED.id);

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(STARTED);
        expect(gameService.startGame).toHaveBeenCalledExactlyOnceWith(CREATED.id);
    });
});

describe("US-010/CA-60 - POST /api/v1/games/:id/start does not read its body", () => {
    it("should open the game when the body is empty, whatever the content type announced", async () => {
        vi.mocked(gameService.startGame).mockReturnValue(STARTED);

        const response = await startGame(CREATED.id, { headers: { "content-type": "application/json" }, payload: "" });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(STARTED);
    });
    it.each([
        ["without body and without content type", {}],
        ["with the empty object", { headers: { "content-type": "application/json" }, payload: "{}" }],
        ["with a body that holds fields", { headers: { "content-type": "application/json" }, payload: '{"status":"COMPLETED","participants":["Zoé"]}' }]
    ])("should open the game %s, and read nothing of the body", async (_label, init) => {
        vi.mocked(gameService.startGame).mockReturnValue(STARTED);

        const response = await startGame(CREATED.id, init);

        expect(response.statusCode).toBe(200);
        expect(gameService.startGame).toHaveBeenCalledExactlyOnceWith(CREATED.id);
    });
});

describe("US-010/CA-62 - POST /api/v1/games/:id/start answers 422 INVALID_TRANSITION to a game that is not PENDING", () => {
    it("should answer 422 with the standard body and the message of the transition refused", async () => {
        vi.mocked(gameService.startGame).mockImplementation(() => { throw new InvalidTransitionError("OPEN", "OPEN"); });

        const response = await startGame(CREATED.id);

        expect(response.statusCode).toBe(422);
        expect(response.json()).toEqual({ status: 422, error: "INVALID_TRANSITION", message: "Cannot transition from OPEN to OPEN." });
    });
});

function deleteGame(id: string, init: { headers?: Record<string, string>, payload?: string } = {}): Promise<LightMyRequestResponse> {
    return app.inject({ method: "DELETE", url: `/api/v1/games/${id}`, ...init });
}

describe("US-010/CA-47 - DELETE /api/v1/games/:id answers 204 once the game is deleted", () => {
    it("should answer 204 with no body, the service asked to delete the game of the id of the path", async () => {
        const response = await deleteGame(CREATED.id);

        expect(response.statusCode).toBe(204);
        expect(response.body).toBe("");
        expect(gameService.deleteGame).toHaveBeenCalledExactlyOnceWith(CREATED.id);
    });
});

describe("US-010/CA-51 - DELETE /api/v1/games/:id ignores its body and its content type", () => {
    it.each(IGNORED_REQUEST_BODIES)("should delete the game and answer 204 with %s, and read nothing of it", async (_label, init) => {
        const response = await deleteGame(CREATED.id, init);

        expect(response.statusCode).toBe(204);
        expect(gameService.deleteGame).toHaveBeenCalledExactlyOnceWith(CREATED.id);
    });
});

describe("US-010/CA-15 and CA-18a - List the games", () => {
    const PAGE = { data: [{ ...CREATED, quiz_name: "Culture générale" }], page: 1, limit: 20, total: 1, total_pages: 1 };

    beforeEach(() => {
        vi.mocked(gameService.getAll).mockReturnValue(PAGE);
    });

    it("should answer 200 with the page the service returns", async () => {
        const response = await app.inject({ method: "GET", url: "/api/v1/games" });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(PAGE);
    });
    it("should ask the service for the first page of 20 games when the request gives neither page nor limit", async () => {
        await app.inject({ method: "GET", url: "/api/v1/games" });

        expect(gameService.getAll).toHaveBeenCalledExactlyOnceWith(1, 20);
    });
    it("should hand the page and the limit of the query to the service", async () => {
        await app.inject({ method: "GET", url: "/api/v1/games?page=2&limit=5" });

        expect(gameService.getAll).toHaveBeenCalledExactlyOnceWith(2, 5);
    });
    it("should accept the greatest limit, 100", async () => {
        const response = await app.inject({ method: "GET", url: "/api/v1/games?limit=100" });

        expect(response.statusCode).toBe(200);
        expect(gameService.getAll).toHaveBeenCalledExactlyOnceWith(1, 100);
    });
    it("should accept the greatest page, the largest safe integer", async () => {
        const response = await app.inject({ method: "GET", url: "/api/v1/games?page=9007199254740991" });

        expect(response.statusCode).toBe(200);
        expect(gameService.getAll).toHaveBeenCalledExactlyOnceWith(9007199254740991, 20);
    });
});

describe("US-010/CA-18b and CA-18c - The pagination of the list of games is checked before the service is called", () => {
    it.each(["limit=101", "limit=0", "limit=-3", "limit=A", "limit=1.5", "limit=", "page=0", "page=-1", "page=A", "page=1.5", "page=", "page=9007199254740992"])(
        "should answer 400 INVALID_PAGINATION to ?%s without calling the service", async (query) => {
            const response = await app.inject({ method: "GET", url: `/api/v1/games?${query}` });

            expect(response.statusCode).toBe(400);
            expect(response.json()).toEqual({ status: 400, error: "INVALID_PAGINATION", message: "Invalid pagination parameters." });
            expect(gameService.getAll).not.toHaveBeenCalled();
        });
});

const COMPLETE_PAYLOAD = '{"status":"COMPLETED"}';
const COMPLETED: Game = { ...CREATED, status: "COMPLETED", last_updated_at: "2026-11-28T10:30:00.000Z" };

function patchGame(id: string, payload: string, headers: Record<string, string> = { "content-type": "application/json" }): Promise<LightMyRequestResponse> {
    return app.inject({ method: "PATCH", url: `/api/v1/games/${id}`, headers, payload });
}

async function expectPatchRefusal(payload: string, body: { status: number, error: string, message: string }, update = patchGame) {
    const response = await update(CREATED.id, payload);

    expect(response.statusCode).toBe(body.status);
    expect(response.json()).toEqual(body);
    expectNoUpdate();
}

function expectNoUpdate() {
    expect(gameService.updateGame).not.toHaveBeenCalled();
    expect(gameService.patchGame).not.toHaveBeenCalled();
}

describe("US-010/CA-36 - PATCH /api/v1/games/:id answers the game updated", () => {
    it("should answer 200 with the game of the service, asked for the id of the path and the status of the body", async () => {
        vi.mocked(gameService.patchGame).mockReturnValue(COMPLETED);

        const response = await patchGame(CREATED.id, COMPLETE_PAYLOAD);

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(COMPLETED);
        expect(gameService.patchGame).toHaveBeenCalledExactlyOnceWith(CREATED.id, { status: "COMPLETED" });
    });
    it("should hand the service the status whatever its value, the machine of the service judges it", async () => {
        await patchGame(CREATED.id, '{"status":"OPEN"}');

        expect(gameService.patchGame).toHaveBeenCalledExactlyOnceWith(CREATED.id, { status: "OPEN" });
    });
});

describe.each([
    ["PATCH", "CA-36 to CA-45", (id: string) => patchGame(id, COMPLETE_PAYLOAD), () => vi.mocked(gameService.patchGame)],
    ["PUT", "CA-23 to CA-34", (id: string) => putGame(id, REPLACE_PAYLOAD), () => vi.mocked(gameService.updateGame)]
] as const)("US-010/%s - %s - The update answers the refusals of the service with their code", (_method, _criteria, update, serviceCall) => {
    it.each([
        ["a transition the machine does not have", new InvalidTransitionError("PENDING", "COMPLETED"), 422, { status: 422, error: "INVALID_TRANSITION", message: "Cannot transition from PENDING to COMPLETED." }],
        ["a malformed id", new InvalidUuidError(), 400, { status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." }],
        ["an unknown game", new NotFoundError(), 404, { status: 404, error: "NOT_FOUND", message: "The requested game was not found." }]
    ])("should answer %s with its status and its standard body", async (_label, error, _status, body) => {
        await expectServiceRefusalAnswered(serviceCall(), () => update(CREATED.id), error, body);
    });
});

describe.each([
    ["PATCH", "CA-45", patchGame],
    ["PUT", "CA-34", putGame]
] as const)("US-010/%s - %s - The update judges the form of the id before the body", (_method, _criterion, update) => {
    it.each(["pas-un-uuid", "019d9a00-0000-7000-8000-00000000000"])("should answer 400 INVALID_UUID for the id %j, whatever the body, without calling the service", async (id) => {
        const response = await update(id, "null");

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." });
        expectNoUpdate();
    });
});

describe.each([
    ["PATCH", "CA-46", (id: string, payload: string, headers?: Record<string, string>) => patchGame(id, payload, headers)],
    ["PUT", "CA-35", (id: string, payload: string, headers?: Record<string, string>) => putGame(id, payload, headers)]
] as const)("US-010/%s - %s - An update whose content type is not application/json in utf-8 is refused with 415", (method, _criterion, update) => {
    it.each(["text/plain", "application/xml", "application/x-www-form-urlencoded", "application/json; charset=latin1"])("should answer the native 415 to the content type %s", async (contentType) => {
        const response = await update(CREATED.id, COMPLETE_PAYLOAD, { "content-type": contentType });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(UNSUPPORTED_MEDIA_TYPE);
        expectNoUpdate();
    });
    it("should answer the native 415 without content type and without body, before the form of the id", async () => {
        const response = await app.inject({ method, url: "/api/v1/games/pas-un-uuid" });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(UNSUPPORTED_MEDIA_TYPE);
    });
});

describe.each([
    ["PATCH", (id: string, headers: Record<string, string>) => patchGame(id, COMPLETE_PAYLOAD, headers)],
    ["PUT", (id: string, headers: Record<string, string>) => putGame(id, REPLACE_PAYLOAD, headers)]
] as const)("US-010/CA-53 and CA-54 - Only an administrator with a valid token updates a game by %s", (_method, update) => {
    beforeEach(() => {
        app = Fastify();
        app.register(gameRoute, { gameService, gameResultsService, uuidValidator: new UuidFormatValidator(), tokenValidator, tokenDecoder, middleware: authenticationMiddleware });
    });

    it("should answer 401 to an update with a token that is not valid, and 403 to a user who is not an administrator", async () => {
        vi.mocked(tokenValidator.validateToken).mockReturnValue(false);
        const unauthorized = await update(CREATED.id, { authorization: "Bearer invalid", "content-type": "application/json" });
        vi.mocked(tokenValidator.validateToken).mockReturnValue(true);
        vi.mocked(tokenDecoder.decode).mockReturnValue({ role: UserRole.PLAYER });
        const forbidden = await update(CREATED.id, { authorization: "Bearer player", "content-type": "application/json" });

        expect(unauthorized.statusCode).toBe(401);
        expect(forbidden.statusCode).toBe(403);
        expectNoUpdate();
    });
    it("should update the game for an administrator", async () => {
        vi.mocked(gameService.updateGame).mockReturnValue(COMPLETED);
        vi.mocked(gameService.patchGame).mockReturnValue(COMPLETED);

        const response = await update(CREATED.id, { authorization: "Bearer admin", "content-type": "application/json" });

        expect(response.statusCode).toBe(200);
    });
});

const REPLACE_PAYLOAD = JSON.stringify({ quiz_id: QUIZ_ID, status: "COMPLETED", participants: ["Alice", "Bob"] });

function putGame(id: string, payload: string, headers: Record<string, string> = { "content-type": "application/json" }): Promise<LightMyRequestResponse> {
    return app.inject({ method: "PUT", url: `/api/v1/games/${id}`, headers, payload });
}

describe("US-010/CA-22 and CA-23 - PUT /api/v1/games/:id answers the game updated", () => {
    it("should answer 200 with the game of the service, asked for the id of the path and the fields of the body", async () => {
        vi.mocked(gameService.updateGame).mockReturnValue(COMPLETED);

        const response = await putGame(CREATED.id, REPLACE_PAYLOAD);

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(COMPLETED);
        expect(gameService.updateGame).toHaveBeenCalledExactlyOnceWith(CREATED.id, { quiz_id: QUIZ_ID, status: "COMPLETED", participants: ["Alice", "Bob"] });
    });
});

describe.each([
    ["PATCH", "CA-43 amended", patchGame, () => vi.mocked(gameService.patchGame)],
    ["PUT", "CA-32", putGame, () => vi.mocked(gameService.updateGame)]
] as const)("US-010/%s - %s and decisions #10 and #223 - The update judges the body before the service", (_method, _criterion, update, serviceCall) => {
    const expectUpdateRefusal = (payload: string, body: { status: number, error: string, message: string }) => expectPatchRefusal(payload, body, update);
    const FIELDS_REQUIRED = { status: 400, error: "VALIDATION_ERROR", message: "Game status or participants is required." };

    it.each(["null", "[]", '"COMPLETED"', "42", "true"])("should answer 400 INVALID_BODY for %s", async (payload) => {
        await expectUpdateRefusal(payload, { status: 400, error: "INVALID_BODY", message: "Request body must be a JSON object." });
    });
    it.each([
        ["quiz_id", '{"quiz_id":42,"status":42,"participants":42}', "a string"],
        ["status", '{"status":["COMPLETED"],"participants":"Alice"}', "a string"],
        ["participants", '{"participants":{"order":1,"name":"Alice"}}', "an array"]
    ])("should answer 400 VALIDATION_ERROR naming the first mistyped field, %s, in the order quiz_id, status, participants", async (field, payload, expected) => {
        await expectUpdateRefusal(payload, { status: 400, error: "VALIDATION_ERROR", message: `Game ${field} must be ${expected}.` });
    });
    it("should judge a mistyped field before an unknown field", async () => {
        await expectUpdateRefusal('{"extra":true,"participants":"Alice"}', { status: 400, error: "VALIDATION_ERROR", message: "Game participants must be an array." });
    });
    it.each([
        ["an id", `{"id":"${CREATED.id}","participants":["Alice"]}`, "id"],
        ["every unknown field, in the order of the body", '{"omega":1,"status":"COMPLETED","beta":2}', "omega, beta"],
        ["an unknown field alone, before the missing fields", '{"extra":true}', "extra"]
    ])("should answer 400 UNKNOWN_FIELDS naming %s", async (_label, payload, names) => {
        await expectUpdateRefusal(payload, { status: 400, error: "UNKNOWN_FIELDS", message: `Unknown field(s): ${names}.` });
    });
    it.each(["{}", `{"quiz_id":"${QUIZ_ID}"}`, '{"status":null,"participants":null}', `{"quiz_id":null}`])("should answer 400 VALIDATION_ERROR for the body %s, which has neither status nor participants", async (payload) => {
        await expectUpdateRefusal(payload, FIELDS_REQUIRED);
    });
    it.each([
        ["the status alone", '{"status":"COMPLETED"}', { status: "COMPLETED" }],
        ["the participants alone, whatever they hold", '{"participants":[{"order":2,"name":"Robert"},"Zoé"]}', { participants: [{ order: 2, name: "Robert" }, "Zoé"] }],
        ["the quiz id and the status, null fields left out as missing", `{"quiz_id":"${QUIZ_ID}","status":"COMPLETED","participants":null}`, { quiz_id: QUIZ_ID, status: "COMPLETED" }]
    ])("should hand the service a body of %s", async (_label, payload, input) => {
        await update(CREATED.id, payload);

        expect(serviceCall()).toHaveBeenCalledExactlyOnceWith(CREATED.id, input);
    });
});

describe("US-010/CA-24 and CA-22 amended (decision #223) - PUT /api/v1/games/:id answers the refusals that only a PUT meets", () => {
    it.each([
        ["a quiz id other than that of the game", new ImmutableFieldError(), 400, { status: 400, error: "IMMUTABLE_FIELD", message: "quiz_id cannot be changed after creation." }],
        ["new participants for a started game", new GameAlreadyStartedError(), 409, { status: 409, error: "GAME_ALREADY_STARTED", message: "Participants cannot be changed once the game has started." }],
        ["a participant name the rules refuse", new ValidationError('Participant name "Bob" is not unique.'), 400, { status: 400, error: "VALIDATION_ERROR", message: 'Participant name "Bob" is not unique.' }]
    ])("should answer %s with its status and its standard body", async (_label, error, status, body) => {
        vi.mocked(gameService.updateGame).mockImplementation(() => { throw error; });

        const response = await putGame(CREATED.id, REPLACE_PAYLOAD);

        expect([response.statusCode, response.json()]).toEqual([status, body]);
    });
});

describe("US-010/CA-38 - PATCH /api/v1/games/:id answers the refusal that only a rename meets", () => {
    it("should answer an order the game has no participant at with 404 PARTICIPANT_NOT_FOUND and the message of the service", async () => {
        await expectServiceRefusalAnswered(vi.mocked(gameService.patchGame), () => patchGame(CREATED.id, '{"participants":[{"order":9,"name":"Robert"}]}'), new ParticipantNotFoundError(9),
            { status: 404, error: "PARTICIPANT_NOT_FOUND", message: "No participant found at order 9 for this game." });
    });
});

const RESULTS: GameResults = {
    game_id: CREATED.id, quiz_id: QUIZ_ID, status: "COMPLETED",
    ranking: [{ rank: 1, order: 1, name: "Alice", score: 10, total_time_ms: 3200 }],
    questions: [{ question_id: "019d6cdd-0000-7000-8000-000000000001", answers: [{ participant_order: 1, answer: "A", time_ms: 3200, points_earned: 10, cumulative_score: 10 }] }]
};

function getResults(id: string): Promise<LightMyRequestResponse> {
    return app.inject({ method: "GET", url: `/api/v1/games/${id}/results` });
}

describe("US-013/CA-1 and CA-2 - GET /api/v1/games/:id/results answers the results of the game", () => {
    it("should answer 200 with the results of the service, asked for the id of the path", async () => {
        vi.mocked(gameResultsService.getResults).mockReturnValue(RESULTS);

        const response = await getResults(CREATED.id);

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(RESULTS);
        expect(gameResultsService.getResults).toHaveBeenCalledExactlyOnceWith(CREATED.id);
    });
});

describe("US-013/CA-7, CA-8 and CA-9 - GET /api/v1/games/:id/results answers the refusals of the service with their code", () => {
    it.each([
        ["a game that is not completed", new GameNotCompletedError(), 409, { status: 409, error: "GAME_NOT_COMPLETED", message: "Results are only available for games that are completed or in error." }],
        ["an unknown game", new NotFoundError(), 404, { status: 404, error: "NOT_FOUND", message: "The requested game was not found." }],
        ["a malformed id", new InvalidUuidError(), 400, { status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." }]
    ])("should answer %s with its status and its standard body", async (_label, error, status, body) => {
        vi.mocked(gameResultsService.getResults).mockImplementation(() => { throw error; });

        const response = await getResults(CREATED.id);

        expect(response.statusCode).toBe(status);
        expect(response.json()).toEqual(body);
    });
});
