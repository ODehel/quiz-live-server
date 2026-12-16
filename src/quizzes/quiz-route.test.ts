import Fastify, { FastifyInstance, LightMyRequestResponse } from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";
import quizRoute from "./quiz-route";
import { QuizService } from "./quiz-service.interface";
import { CreatedQuiz } from "./created-quiz.interface";
import { QuizListItem } from "./quiz-list-item.interface";
import { Quiz } from "./quiz.interface";
import { TokenValidator } from "../authentication/token-validator.interface";
import { TokenDecoder } from "../authentication/token-decoder.interface";
import { UserRole } from "../users/user-role";
import authenticationMiddleware from "../authentication/authentication-middleware";
import { ValidationError } from "./validation-error";
import { NotFoundError } from "../common/not-found-error";
import { InvalidUuidError } from "./invalid-uuid-error";
import { QuestionNotFoundError } from "./question-not-found-error";
import { QuizAlreadyExistsError } from "./quiz-already-exists-error";
import { QuizInUseError } from "./quiz-in-use-error";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { IGNORED_REQUEST_BODIES } from "../test-support/ignored-request-bodies";
import { quizIdOf } from "./quiz-id";
import { questionIdOf } from "../questions/question-id";

const QUESTION_IDS = Array.from({ length: 10 }, (_, index) => questionIdOf(`019d6c17-1c08-7161-9358-fe4a116fb3${String(index).padStart(2, "0")}`));
const CREATED: CreatedQuiz = { id: quizIdOf("019d92d2-e1f6-7d05-9803-3948dbc4c416"), name: "Culture générale", question_count: 10, created_at: "2026-11-28T10:00:00.000Z", last_updated_at: null };

let app: FastifyInstance;
let quizService: QuizService;
let tokenValidator: TokenValidator;
let tokenDecoder: TokenDecoder;

beforeEach(() => {
    quizService = { createQuiz: vi.fn().mockReturnValue(CREATED), updateQuiz: vi.fn(), deleteQuiz: vi.fn(), getQuizById: vi.fn(), getAll: vi.fn() };
    tokenValidator = { validateToken: vi.fn().mockReturnValue(true), inspectToken: vi.fn() };
    tokenDecoder = { decode: vi.fn().mockReturnValue({ role: UserRole.ADMIN }) };
    app = Fastify();
    app.register(quizRoute, { quizService, tokenValidator, tokenDecoder, uuidValidator: new UuidFormatValidator(), middleware: async () => { } });
});

function postQuiz(payload: string): Promise<LightMyRequestResponse> {
    return app.inject({ method: "POST", url: "/api/v1/quizzes", headers: { "content-type": "application/json" }, payload });
}

describe("US-008/CA-1 - Create a quiz", () => {
    it("should answer 201 with the quiz created by the service", async () => {
        const response = await postQuiz(JSON.stringify({ name: "Culture générale", question_ids: QUESTION_IDS }));

        expect(response.statusCode).toBe(201);
        expect(response.json()).toEqual(CREATED);
    });
    it("should hand the name and the question ids of the body to the service", async () => {
        await postQuiz(JSON.stringify({ name: "Culture générale", question_ids: QUESTION_IDS }));

        expect(quizService.createQuiz).toHaveBeenCalledExactlyOnceWith({ name: "Culture générale", question_ids: QUESTION_IDS });
    });
});

describe("US-008/CA-3 to CA-8 - The refusals of the service are answered with their code", () => {
    const UNKNOWN_QUESTION_ID = "019d6c17-1c08-7161-9358-fe4a116fb399";

    it.each([
        ["a validation error", new ValidationError("Quiz name is wrong."), 400, { status: 400, error: "VALIDATION_ERROR", message: "Quiz name is wrong." }],
        ["a malformed id", new InvalidUuidError(), 400, { status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." }],
        ["an unknown question", new QuestionNotFoundError(UNKNOWN_QUESTION_ID), 404, { status: 404, error: "QUESTION_NOT_FOUND", message: `Question not found: ${UNKNOWN_QUESTION_ID}.` }],
        ["a name already taken", new QuizAlreadyExistsError(), 409, { status: 409, error: "QUIZ_ALREADY_EXISTS", message: "A quiz with this name already exists." }]
    ])("should answer %s with its status and its standard body", async (_label, error, status, body) => {
        vi.mocked(quizService.createQuiz).mockImplementation(() => { throw error; });

        const response = await postQuiz(JSON.stringify({ name: "Culture générale", question_ids: QUESTION_IDS }));

        expect(response.statusCode).toBe(status);
        expect(response.json()).toEqual(body);
    });
});

describe("US-008/CA-49 - An unexpected error is answered with the standard 500 and logged", () => {
    let logLines: string[];

    beforeEach(() => {
        logLines = [];
        app = Fastify({ logger: { level: "error", stream: { write: (line: string) => { logLines.push(line); } } } });
        app.register(quizRoute, { quizService, tokenValidator, tokenDecoder, uuidValidator: new UuidFormatValidator(), middleware: async () => { } });
        vi.mocked(quizService.createQuiz).mockImplementation(() => { throw new Error("SQLITE_BUSY: database is locked"); });
    });

    it("should answer the standard body, without the technical message", async () => {
        const response = await postQuiz(JSON.stringify({ name: "Culture générale", question_ids: QUESTION_IDS }));

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual({ status: 500, error: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred. Please try again later." });
    });
    it("should log the technical message at error level", async () => {
        await postQuiz(JSON.stringify({ name: "Culture générale", question_ids: QUESTION_IDS }));

        const logs = logLines.map(line => JSON.parse(line) as Record<string, unknown>);
        expect(logs).toContainEqual(expect.objectContaining({ level: 50, err: expect.objectContaining({ message: "SQLITE_BUSY: database is locked" }) as unknown }));
    });
    it.each([
        ["the list", "/api/v1/quizzes"],
        ["a quiz", `/api/v1/quizzes/${CREATED.id}`]
    ])("should answer the standard 500, without the technical message, and log it, when reading %s fails", async (_label, url) => {
        vi.mocked(quizService.getAll).mockImplementation(() => { throw new Error("SQLITE_BUSY: database is locked"); });
        vi.mocked(quizService.getQuizById).mockImplementation(() => { throw new Error("SQLITE_BUSY: database is locked"); });

        const response = await app.inject({ method: "GET", url });

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual({ status: 500, error: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred. Please try again later." });
        expect(logLines.map(line => JSON.parse(line) as Record<string, unknown>)).toContainEqual(expect.objectContaining({ level: 50, err: expect.objectContaining({ message: "SQLITE_BUSY: database is locked" }) as unknown }));
    });
    it("should not log a refusal of the service", async () => {
        vi.mocked(quizService.createQuiz).mockImplementation(() => { throw new QuizAlreadyExistsError(); });

        await postQuiz(JSON.stringify({ name: "Culture générale", question_ids: QUESTION_IDS }));

        expect(logLines).toEqual([]);
    });
});

const VALID_NAME = "Culture générale";

async function expectRefusal(payload: string, body: { status: number, error: string, message: string }) {
    const response = await postQuiz(payload);

    expect(response.statusCode).toBe(body.status);
    expect(response.json()).toEqual(body);
    expect(quizService.createQuiz).not.toHaveBeenCalled();
}

describe("US-008/CA-14 - A body that is valid JSON but not an object is refused with INVALID_BODY", () => {
    it.each(["null", "[]", `["${VALID_NAME}"]`, `"${VALID_NAME}"`, "42", "true"])("should answer 400 INVALID_BODY for %s without calling the service", async (payload) => {
        await expectRefusal(payload, { status: 400, error: "INVALID_BODY", message: "Request body must be a JSON object." });
    });
});

const NAME_NOT_A_STRING = { status: 400, error: "VALIDATION_ERROR", message: "Quiz name must be a string." };
const IDS_NOT_AN_ARRAY = { status: 400, error: "VALIDATION_ERROR", message: "Quiz question_ids must be an array." };

describe("US-008/CA-3 and CA-5 - A mistyped field is refused with VALIDATION_ERROR before a missing or an unknown one", () => {
    it.each(["42", "true", "0", "false", `["${VALID_NAME}"]`, `{"first":"${VALID_NAME}"}`])("should refuse a name written %s", async (name) => {
        await expectRefusal(`{"name":${name},"question_ids":${JSON.stringify(QUESTION_IDS)}}`, NAME_NOT_A_STRING);
    });
    it.each(["42", "true", "0", "false", `"${QUESTION_IDS[0]}"`, `{"first":"${QUESTION_IDS[0]}"}`])("should refuse question_ids written %s", async (ids) => {
        await expectRefusal(`{"name":"${VALID_NAME}","question_ids":${ids}}`, IDS_NOT_AN_ARRAY);
    });
    it("should judge a mistyped name before mistyped question_ids", async () => {
        await expectRefusal('{"name":42,"question_ids":"x"}', NAME_NOT_A_STRING);
    });
    it("should judge a mistyped name before missing question_ids", async () => {
        await expectRefusal('{"name":42}', NAME_NOT_A_STRING);
    });
    it("should judge mistyped question_ids before a missing name", async () => {
        await expectRefusal('{"question_ids":"x"}', IDS_NOT_AN_ARRAY);
    });
    it("should judge a mistyped field before an unknown field", async () => {
        await expectRefusal('{"name":42,"extra":true}', NAME_NOT_A_STRING);
    });
});

const NAME_REQUIRED = { status: 400, error: "VALIDATION_ERROR", message: "Quiz name is required." };
const IDS_REQUIRED = { status: 400, error: "VALIDATION_ERROR", message: "Quiz question_ids is required." };

describe("US-008/CA-3 and CA-5 - A missing or null field is refused with VALIDATION_ERROR before an unknown one", () => {
    it.each(["{}", '{"name":null}', `{"question_ids":${JSON.stringify(QUESTION_IDS)}}`, `{"name":null,"question_ids":${JSON.stringify(QUESTION_IDS)}}`])("should refuse %s for its name", async (payload) => {
        await expectRefusal(payload, NAME_REQUIRED);
    });
    it.each([`{"name":"${VALID_NAME}"}`, `{"name":"${VALID_NAME}","question_ids":null}`])("should refuse %s for its question_ids", async (payload) => {
        await expectRefusal(payload, IDS_REQUIRED);
    });
    it("should judge a missing name before missing question_ids", async () => {
        await expectRefusal('{"extra":true}', NAME_REQUIRED);
    });
    it("should judge missing question_ids before an unknown field", async () => {
        await expectRefusal(`{"name":"${VALID_NAME}","extra":true}`, IDS_REQUIRED);
    });
});

describe("US-008/CA-12 - A body that holds a field other than name and question_ids is refused with UNKNOWN_FIELDS", () => {
    const withExtra = (extra: Record<string, unknown>) => JSON.stringify({ name: VALID_NAME, question_ids: QUESTION_IDS, ...extra });

    it("should name the unknown field", async () => {
        await expectRefusal(withExtra({ difficulty: 3 }), { status: 400, error: "UNKNOWN_FIELDS", message: "Unknown field(s): difficulty." });
    });
    it("should name every unknown field, in the order of the body", async () => {
        await expectRefusal(withExtra({ zeta: 1, alpha: 2 }), { status: 400, error: "UNKNOWN_FIELDS", message: "Unknown field(s): zeta, alpha." });
    });
    it("should refuse an id, which the creation generates", async () => {
        await expectRefusal(withExtra({ id: CREATED.id }), { status: 400, error: "UNKNOWN_FIELDS", message: "Unknown field(s): id." });
    });
    it("should judge an unknown field before the form of the name, which only the service judges", async () => {
        await expectRefusal(JSON.stringify({ name: "m", question_ids: QUESTION_IDS, extra: true }), { status: 400, error: "UNKNOWN_FIELDS", message: "Unknown field(s): extra." });
    });
});

const UNSUPPORTED_MEDIA_TYPE = { code: "FST_ERR_CTP_INVALID_MEDIA_TYPE", error: "Unsupported Media Type", message: "Unsupported Media Type", statusCode: 415 };
const CREATION_PAYLOAD = JSON.stringify({ name: VALID_NAME, question_ids: QUESTION_IDS });

describe("US-008/CA-13 - A creation whose content type is not application/json in utf-8 is refused with 415", () => {
    it.each(["text/plain", "application/xml", "application/x-www-form-urlencoded", "application/json; charset=latin1", "Application/JSON; CHARSET=ISO-8859-1"])("should answer the native 415 to the content type %s", async (contentType) => {
        const response = await app.inject({ method: "POST", url: "/api/v1/quizzes", headers: { "content-type": contentType }, payload: CREATION_PAYLOAD });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(UNSUPPORTED_MEDIA_TYPE);
        expect(quizService.createQuiz).not.toHaveBeenCalled();
    });
    it("should answer the native 415 to a creation without content type and without body", async () => {
        const response = await app.inject({ method: "POST", url: "/api/v1/quizzes" });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(UNSUPPORTED_MEDIA_TYPE);
    });
    it.each(["application/json", "application/json; charset=utf-8", "application/json; charset=UTF-8"])("should accept the content type %s", async (contentType) => {
        const response = await app.inject({ method: "POST", url: "/api/v1/quizzes", headers: { "content-type": contentType }, payload: CREATION_PAYLOAD });

        expect(response.statusCode).toBe(201);
    });
});

describe("US-008/CA-45 and CA-46 - Only an administrator with a valid token creates a quiz, whatever the content type", () => {
    const UNAUTHORIZED = { status: 401, error: "UNAUTHORIZED", message: "Authentication token is missing or invalid." };
    const FORBIDDEN = { status: 403, error: "FORBIDDEN", message: "You do not have permission to perform this action." };

    beforeEach(() => {
        app = Fastify();
        app.register(quizRoute, { quizService, tokenValidator, tokenDecoder, uuidValidator: new UuidFormatValidator(), middleware: authenticationMiddleware });
    });

    it.each([
        ["without token", {}],
        ["with a token that is not valid", { authorization: "Bearer invalid" }]
    ])("should answer 401 to a creation %s, without content type as with it", async (_label, headers) => {
        vi.mocked(tokenValidator.validateToken).mockReturnValue(false);

        for (const contentType of [{}, { "content-type": "application/json" }]) {
            const response = await app.inject({ method: "POST", url: "/api/v1/quizzes", headers: { ...headers, ...contentType }, payload: CREATION_PAYLOAD });

            expect(response.statusCode).toBe(401);
            expect(response.json()).toEqual(UNAUTHORIZED);
        }
        expect(quizService.createQuiz).not.toHaveBeenCalled();
    });
    it("should answer 403 to a creation by a user who is not an administrator, without content type as with it", async () => {
        vi.mocked(tokenDecoder.decode).mockReturnValue({ role: UserRole.PLAYER });

        for (const contentType of [{}, { "content-type": "application/json" }]) {
            const response = await app.inject({ method: "POST", url: "/api/v1/quizzes", headers: { authorization: "Bearer player", ...contentType }, payload: CREATION_PAYLOAD });

            expect(response.statusCode).toBe(403);
            expect(response.json()).toEqual(FORBIDDEN);
        }
        expect(quizService.createQuiz).not.toHaveBeenCalled();
    });
    it("should create the quiz for an administrator", async () => {
        const response = await app.inject({ method: "POST", url: "/api/v1/quizzes", headers: { authorization: "Bearer admin", "content-type": "application/json" }, payload: CREATION_PAYLOAD });

        expect(response.statusCode).toBe(201);
    });
});

const LISTED: QuizListItem = {
    id: CREATED.id, name: "Culture générale", created_at: "2026-11-28T10:00:00.000Z", last_updated_at: null,
    question_summary: { total: 10, by_level: { "1": { MCQ: 0, SPEED: 10 } } }
};
const PAGE = { data: [LISTED], page: 1, limit: 20, total: 1, total_pages: 1 };

describe("US-008/CA-15 and CA-20 - List the quizzes", () => {
    beforeEach(() => {
        vi.mocked(quizService.getAll).mockReturnValue(PAGE);
    });

    it("should answer 200 with the page the service returns", async () => {
        const response = await app.inject({ method: "GET", url: "/api/v1/quizzes" });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(PAGE);
    });
    it("should ask the service for the first page of 20 quizzes without a name when the request gives none", async () => {
        await app.inject({ method: "GET", url: "/api/v1/quizzes" });

        expect(quizService.getAll).toHaveBeenCalledExactlyOnceWith(1, 20, "");
    });
    it("should ignore a name given more than once, as if no name were given (the CDC says nothing)", async () => {
        await app.inject({ method: "GET", url: "/api/v1/quizzes?name=cul&name=hist" });

        expect(quizService.getAll).toHaveBeenCalledExactlyOnceWith(1, 20, "");
    });
    it("should hand the page, the limit and the name of the query to the service", async () => {
        await app.inject({ method: "GET", url: "/api/v1/quizzes?page=2&limit=5&name=cul" });

        expect(quizService.getAll).toHaveBeenCalledExactlyOnceWith(2, 5, "cul");
    });
    it("should look for nothing in particular when the name is empty, and ignore a query parameter it does not know (the CDC says nothing)", async () => {
        await app.inject({ method: "GET", url: "/api/v1/quizzes?name=&sort=name" });

        expect(quizService.getAll).toHaveBeenCalledExactlyOnceWith(1, 20, "");
    });
});

describe("US-008/CA-21 and CA-22 - The pagination of the list of quizzes is checked before the service is called", () => {
    beforeEach(() => {
        vi.mocked(quizService.getAll).mockReturnValue(PAGE);
    });

    it.each(["limit=101", "limit=200", "limit=0", "limit=-3", "limit=A", "limit=1.5", "limit=", "page=0", "page=-1", "page=A", "page=1.5", "page="])(
        "should answer 400 INVALID_PAGINATION to ?%s without calling the service", async (query) => {
            const response = await app.inject({ method: "GET", url: `/api/v1/quizzes?${query}` });

            expect(response.statusCode).toBe(400);
            expect(response.json()).toEqual({ status: 400, error: "INVALID_PAGINATION", message: "Invalid pagination parameters." });
            expect(quizService.getAll).not.toHaveBeenCalled();
        });
    it("should accept the greatest limit, 100", async () => {
        const response = await app.inject({ method: "GET", url: "/api/v1/quizzes?limit=100" });

        expect(response.statusCode).toBe(200);
        expect(quizService.getAll).toHaveBeenCalledExactlyOnceWith(1, 100, "");
    });
});

describe("US-008/CA-24 - Read a quiz", () => {
    const QUIZ: Quiz = { id: quizIdOf(CREATED.id), name: "Culture générale", question_ids: [...QUESTION_IDS].reverse(), created_at: "2026-11-28T10:00:00.000Z", last_updated_at: null };

    it("should answer 200 with the quiz the service returns, its questions in order", async () => {
        vi.mocked(quizService.getQuizById).mockReturnValue(QUIZ);

        const response = await app.inject({ method: "GET", url: `/api/v1/quizzes/${QUIZ.id}` });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(QUIZ);
        expect(quizService.getQuizById).toHaveBeenCalledExactlyOnceWith(QUIZ.id);
    });
    it("should answer 404 NOT_FOUND with the standard body when the service finds no such quiz", async () => {
        vi.mocked(quizService.getQuizById).mockImplementation(() => { throw new NotFoundError(); });

        const response = await app.inject({ method: "GET", url: `/api/v1/quizzes/${QUIZ.id}` });

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({ status: 404, error: "NOT_FOUND", message: "The requested quiz was not found." });
    });
    it.each(["pas-un-uuid", "019d6cdd-30db-7437-ac57-5826c069522"])("should answer 400 INVALID_UUID with the standard body to the malformed id %j, without calling the service", async (id) => {
        const response = await app.inject({ method: "GET", url: `/api/v1/quizzes/${id}` });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." });
        expect(quizService.getQuizById).not.toHaveBeenCalled();
    });
});

const UPDATED: CreatedQuiz = { ...CREATED, name: "Culture générale révisée", last_updated_at: "2026-11-29T08:00:00.000Z" };
const QUIZ_URL = `/api/v1/quizzes/${CREATED.id}`;

function putQuiz(payload: string, url = QUIZ_URL): Promise<LightMyRequestResponse> {
    return app.inject({ method: "PUT", url, headers: { "content-type": "application/json" }, payload });
}

describe("US-008/CA-27 - Update a quiz", () => {
    beforeEach(() => {
        vi.mocked(quizService.updateQuiz).mockReturnValue(UPDATED);
    });

    it("should answer 200 with the quiz updated by the service", async () => {
        const response = await putQuiz(JSON.stringify({ name: "Culture générale révisée", question_ids: QUESTION_IDS }));

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(UPDATED);
    });
    it("should hand the id of the path, the name and the question ids of the body to the service", async () => {
        await putQuiz(JSON.stringify({ name: "Culture générale révisée", question_ids: QUESTION_IDS }));

        expect(quizService.updateQuiz).toHaveBeenCalledExactlyOnceWith(CREATED.id, { name: "Culture générale révisée", question_ids: QUESTION_IDS });
    });
});

describe("US-008/CA-29 and CA-33 - The refusals of the service are answered to an update with their code", () => {
    const UNKNOWN_QUESTION_ID = "019d6c17-1c08-7161-9358-fe4a116fb399";

    it.each([
        ["a validation error", new ValidationError("Quiz name is wrong."), 400, { status: 400, error: "VALIDATION_ERROR", message: "Quiz name is wrong." }],
        ["a malformed question id", new InvalidUuidError(), 400, { status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." }],
        ["an unknown quiz", new NotFoundError(), 404, { status: 404, error: "NOT_FOUND", message: "The requested quiz was not found." }],
        ["an unknown question", new QuestionNotFoundError(UNKNOWN_QUESTION_ID), 404, { status: 404, error: "QUESTION_NOT_FOUND", message: `Question not found: ${UNKNOWN_QUESTION_ID}.` }],
        ["a name already taken", new QuizAlreadyExistsError(), 409, { status: 409, error: "QUIZ_ALREADY_EXISTS", message: "A quiz with this name already exists." }]
    ])("should answer %s with its status and its standard body", async (_label, error, status, body) => {
        vi.mocked(quizService.updateQuiz).mockImplementation(() => { throw error; });

        const response = await putQuiz(JSON.stringify({ name: "Culture générale", question_ids: QUESTION_IDS }));

        expect(response.statusCode).toBe(status);
        expect(response.json()).toEqual(body);
    });
});

const INVALID_UUID = { status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." };
const VALID_UPDATE = JSON.stringify({ name: "Culture générale révisée", question_ids: QUESTION_IDS });

describe("US-008/CA-34 - An update whose id in the path is malformed is refused with INVALID_UUID before the body is read", () => {
    it.each([
        "/api/v1/quizzes/pas-un-uuid",
        "/api/v1/quizzes/019d6cdd-30db-7437-ac57-5826c069522",
        "/api/v1/quizzes/"
    ])("should answer 400 INVALID_UUID to %s without calling the service", async (url) => {
        const response = await putQuiz(VALID_UPDATE, url);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(INVALID_UUID);
        expect(quizService.updateQuiz).not.toHaveBeenCalled();
    });
    it("should judge the id of the path before a body that is not an object", async () => {
        const response = await putQuiz("[]", "/api/v1/quizzes/pas-un-uuid");

        expect(response.json()).toEqual(INVALID_UUID);
    });
});

async function expectPutRefusal(payload: string, body: { status: number, error: string, message: string }) {
    const response = await putQuiz(payload);

    expect(response.statusCode).toBe(body.status);
    expect(response.json()).toEqual(body);
    expect(quizService.updateQuiz).not.toHaveBeenCalled();
}

describe("US-008/CA-29 - An update whose body is valid JSON but not an object is refused with INVALID_BODY", () => {
    it.each(["null", "[]", `["${VALID_NAME}"]`, `"${VALID_NAME}"`, "42", "true"])("should answer 400 INVALID_BODY for %s without calling the service", async (payload) => {
        await expectPutRefusal(payload, { status: 400, error: "INVALID_BODY", message: "Request body must be a JSON object." });
    });
});

describe("US-008/CA-32 - The id in the body of an update must be well formed and the one of the path", () => {
    const OTHER_ID = "018e4f5a-0000-0000-0000-000000000000";
    const withId = (id: string) => `{"id":${id},"name":"${VALID_NAME}","question_ids":${JSON.stringify(QUESTION_IDS)}}`;
    const ID_MISMATCH = { status: 400, error: "ID_MISMATCH", message: "The ID in the request body does not match the URL parameter." };

    it.each(['"pas-un-uuid"', "null", "42", "true", `["${CREATED.id}"]`, `{"id":"${CREATED.id}"}`, '""'])("should answer 400 INVALID_UUID to the id %s without calling the service", async (id) => {
        await expectPutRefusal(withId(id), INVALID_UUID);
    });
    it("should answer 400 ID_MISMATCH to a well formed id that is not the one of the path", async () => {
        await expectPutRefusal(withId(`"${OTHER_ID}"`), ID_MISMATCH);
    });
    it("should judge the id of the body before the type of the name", async () => {
        await expectPutRefusal('{"id":"pas-un-uuid","name":42}', INVALID_UUID);
        await expectPutRefusal(`{"id":"${OTHER_ID}","name":42}`, ID_MISMATCH);
    });
    it("should accept the id of the path in the body and not hand it to the service", async () => {
        vi.mocked(quizService.updateQuiz).mockReturnValue(UPDATED);

        const response = await putQuiz(withId(`"${CREATED.id}"`));

        expect(response.statusCode).toBe(200);
        expect(quizService.updateQuiz).toHaveBeenCalledExactlyOnceWith(CREATED.id, { name: VALID_NAME, question_ids: QUESTION_IDS });
    });
});

describe("US-008/CA-29 - The fields of an update are judged like those of a creation, the id of the body being allowed", () => {
    const IDS = JSON.stringify(QUESTION_IDS);
    const refusal = (error: string, message: string) => ({ status: 400, error, message });

    it.each([
        ["a name that is not a string", `{"name":42,"question_ids":${IDS}}`, NAME_NOT_A_STRING],
        ["question_ids that are not an array", `{"name":"${VALID_NAME}","question_ids":"x"}`, IDS_NOT_AN_ARRAY],
        ["a mistyped name before mistyped question_ids", '{"name":42,"question_ids":"x"}', NAME_NOT_A_STRING],
        ["a mistyped name before missing question_ids", '{"name":42}', NAME_NOT_A_STRING],
        ["mistyped question_ids before a missing name", '{"question_ids":"x"}', IDS_NOT_AN_ARRAY],
        ["a mistyped field before an unknown field", '{"name":42,"extra":true}', NAME_NOT_A_STRING],
        ["a missing name", `{"question_ids":${IDS}}`, NAME_REQUIRED],
        ["a null name, which is a missing one", `{"name":null,"question_ids":${IDS}}`, NAME_REQUIRED],
        ["missing question_ids", `{"name":"${VALID_NAME}"}`, IDS_REQUIRED],
        ["null question_ids, which are missing ones", `{"name":"${VALID_NAME}","question_ids":null}`, IDS_REQUIRED],
        ["a missing name before missing question_ids", "{}", NAME_REQUIRED],
        ["a missing field before an unknown field", `{"name":"${VALID_NAME}","extra":true}`, IDS_REQUIRED],
        ["an unknown field", `{"name":"${VALID_NAME}","question_ids":${IDS},"difficulty":3}`, refusal("UNKNOWN_FIELDS", "Unknown field(s): difficulty.")],
        ["every unknown field, in the order of the body", `{"zeta":1,"id":"${CREATED.id}","name":"${VALID_NAME}","alpha":2,"question_ids":${IDS}}`, refusal("UNKNOWN_FIELDS", "Unknown field(s): zeta, alpha.")],
        ["an unknown field before the form of the name, which only the service judges", `{"name":"m","question_ids":${IDS},"extra":true}`, refusal("UNKNOWN_FIELDS", "Unknown field(s): extra.")]
    ])("should refuse %s without calling the service", async (_label, payload, body) => {
        await expectPutRefusal(payload, body);
    });
});

describe("US-008/CA-35 - An update whose content type is not application/json in utf-8 is refused with 415 before anything else about the request is judged", () => {
    it.each(["text/plain", "application/xml", "application/x-www-form-urlencoded", "application/json; charset=latin1", "Application/JSON; CHARSET=ISO-8859-1", ""])(
        "should answer the native 415 to the content type %j, even when the id of the path is malformed", async (contentType) => {
            const response = await app.inject({ method: "PUT", url: "/api/v1/quizzes/pas-un-uuid", headers: { "content-type": contentType }, payload: VALID_UPDATE });

            expect(response.statusCode).toBe(415);
            expect(response.json()).toEqual(UNSUPPORTED_MEDIA_TYPE);
            expect(quizService.updateQuiz).not.toHaveBeenCalled();
        });
    it("should answer the native 415 to an update without content type and without body", async () => {
        const response = await app.inject({ method: "PUT", url: QUIZ_URL });

        expect([response.statusCode, response.json()]).toEqual([415, UNSUPPORTED_MEDIA_TYPE]);
    });
    it.each(["application/json", "application/json; charset=utf-8", "application/json; charset=UTF-8"])("should hand an update of content type %s to the service", async (contentType) => {
        vi.mocked(quizService.updateQuiz).mockReturnValue(UPDATED);

        const response = await app.inject({ method: "PUT", url: QUIZ_URL, headers: { "content-type": contentType }, payload: VALID_UPDATE });

        expect(response.statusCode).toBe(200);
        expect(quizService.updateQuiz).toHaveBeenCalledOnce();
    });
});

describe("US-008/CA-45 and CA-46 - Only an administrator with a valid token updates a quiz, whatever the content type", () => {
    function updateAs(headers: Record<string, string>) {
        const protectedApp = Fastify();
        protectedApp.register(quizRoute, { quizService, tokenValidator, tokenDecoder, uuidValidator: new UuidFormatValidator(), middleware: authenticationMiddleware });
        return protectedApp.inject({ method: "PUT", url: QUIZ_URL, headers, payload: VALID_UPDATE });
    }

    it.each([
        ["without token", {}],
        ["with a token that is not valid", { authorization: "Bearer invalid" }]
    ])("should answer 401 to an update %s, without content type as with it", async (_label, headers) => {
        vi.mocked(tokenValidator.validateToken).mockReturnValue(false);

        const answers = [await updateAs(headers), await updateAs({ ...headers, "content-type": "application/json" })];

        expect(answers.map(answer => [answer.statusCode, answer.json<{ error: string }>().error])).toEqual([[401, "UNAUTHORIZED"], [401, "UNAUTHORIZED"]]);
        expect(quizService.updateQuiz).not.toHaveBeenCalled();
    });
    it("should answer 403 to an update by a user who is not an administrator, without content type as with it", async () => {
        vi.mocked(tokenDecoder.decode).mockReturnValue({ role: UserRole.PLAYER });

        const answers = [await updateAs({ authorization: "Bearer player" }), await updateAs({ authorization: "Bearer player", "content-type": "application/json" })];

        expect(answers.map(answer => [answer.statusCode, answer.json<{ error: string }>().error])).toEqual([[403, "FORBIDDEN"], [403, "FORBIDDEN"]]);
        expect(quizService.updateQuiz).not.toHaveBeenCalled();
    });
    it("should update the quiz for an administrator", async () => {
        vi.mocked(quizService.updateQuiz).mockReturnValue(UPDATED);

        expect((await updateAs({ authorization: "Bearer admin", "content-type": "application/json" })).statusCode).toBe(200);
    });
});

describe("US-008/CA-49 - An unexpected error of an update is answered with the standard 500 and logged", () => {
    it("should answer the standard body, without the technical message, and log it at error level", async () => {
        const logged: Record<string, unknown>[] = [];
        app = Fastify({ logger: { level: "error", stream: { write: (line: string) => { logged.push(JSON.parse(line) as Record<string, unknown>); } } } });
        app.register(quizRoute, { quizService, tokenValidator, tokenDecoder, uuidValidator: new UuidFormatValidator(), middleware: async () => { } });
        vi.mocked(quizService.updateQuiz).mockImplementation(() => { throw new Error("SQLITE_BUSY: database is locked"); });

        const response = await putQuiz(VALID_UPDATE);

        expect([response.statusCode, response.json()]).toEqual([500, { status: 500, error: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred. Please try again later." }]);
        expect(logged.map(entry => [entry.level, (entry.err as { message?: string } | undefined)?.message])).toContainEqual([50, "SQLITE_BUSY: database is locked"]);
    });
});

function deleteQuiz(id: string, init: { headers?: Record<string, string>, payload?: string } = {}): Promise<LightMyRequestResponse> {
    return app.inject({ method: "DELETE", url: `/api/v1/quizzes/${id}`, ...init });
}

describe("US-008/CA-36 - DELETE /api/v1/quizzes/:id answers 204 once the quiz is deleted", () => {
    it("should answer 204 with no body, the service asked to delete the quiz of the id of the path", async () => {
        const response = await deleteQuiz(CREATED.id);

        expect(response.statusCode).toBe(204);
        expect(response.body).toBe("");
        expect(quizService.deleteQuiz).toHaveBeenCalledExactlyOnceWith(CREATED.id);
    });
});

describe("US-008/CA-42 - DELETE /api/v1/quizzes/:id ignores its body and its content type", () => {
    it.each(IGNORED_REQUEST_BODIES)("should delete the quiz and answer 204 with %s, and read nothing of it", async (_label, init) => {
        const response = await deleteQuiz(CREATED.id, init);

        expect(response.statusCode).toBe(204);
        expect(quizService.deleteQuiz).toHaveBeenCalledExactlyOnceWith(CREATED.id);
    });
});

describe("US-008/CA-38, CA-40 and CA-41 - The refusals of the service are answered to a deletion with their code", () => {
    it.each([
        ["an unknown quiz", new NotFoundError(), 404, { status: 404, error: "NOT_FOUND", message: "The requested quiz was not found." }],
        ["a quiz that the active game carries", new QuizInUseError(), 403, { status: 403, error: "QUIZ_IN_USE", message: "Cannot delete this quiz: it is referenced by an active game." }]
    ])("should answer %s with its status and its standard body", async (_label, error, status, body) => {
        vi.mocked(quizService.deleteQuiz).mockImplementation(() => { throw error; });

        const response = await deleteQuiz(CREATED.id);

        expect(response.statusCode).toBe(status);
        expect(response.json()).toEqual(body);
    });
});

describe("US-008/CA-40 - A deletion whose id is malformed is refused with INVALID_UUID before the service is called", () => {
    it.each(["not-a-uuid", "019d6cdd-30db-7437-ac57-5826c069522"])("should answer 400 INVALID_UUID with the standard body to the malformed id %j, without calling the service", async (id) => {
        const response = await deleteQuiz(id);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." });
        expect(quizService.deleteQuiz).not.toHaveBeenCalled();
    });
});

// The routes served again with a logger that keeps the lines it writes; the lines are filled as the requests are answered.
function serveLoggingTo(lines: Record<string, unknown>[]): void {
    app = Fastify({ logger: { level: "error", stream: { write: (line: string) => { lines.push(JSON.parse(line) as Record<string, unknown>); } } } });
    app.register(quizRoute, { quizService, tokenValidator, tokenDecoder, uuidValidator: new UuidFormatValidator(), middleware: async () => { } });
}

function expectStandard500(response: LightMyRequestResponse): void {
    expect([response.statusCode, response.json()]).toEqual([500, { status: 500, error: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred. Please try again later." }]);
}

// The level and the message of the error of each line logged.
function errorsLogged(lines: Record<string, unknown>[]): unknown[][] {
    return lines.map(entry => [entry.level, (entry.err as { message?: string } | undefined)?.message]);
}

describe("US-008/CA-49 - An unexpected error of a deletion is answered with the standard 500 and logged", () => {
    it("should answer the standard body, without the technical message, and log it at error level", async () => {
        const logged: Record<string, unknown>[] = [];
        serveLoggingTo(logged);
        vi.mocked(quizService.deleteQuiz).mockImplementation(() => { throw new Error("SQLITE_BUSY: database is locked"); });

        const response = await deleteQuiz(CREATED.id);

        expectStandard500(response);
        expect(errorsLogged(logged)).toContainEqual([50, "SQLITE_BUSY: database is locked"]);
    });
});
