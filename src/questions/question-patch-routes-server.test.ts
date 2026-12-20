import { beforeEach, describe, expect, it, vi } from "vitest";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { as, expectForbidden, expectMethodNotAllowed, expectUnauthorized, INTERNAL_ERROR, RATE_LIMITED, standardError, UNSUPPORTED_MEDIA_TYPE, useUploadFixture } from "../test-support/upload-hub";
import { unusedQuestionUsage } from "../test-support/question-usage-stub";
import { SqliteThemeRepository } from "../themes/sqlite-theme-repository";
import { DefaultQuestionService } from "./default-question-service";
import { questionIdOf } from "./question-id";
import { Question } from "./question.interface";
import { SqliteQuestionRepository } from "./sqlite-question-repository";
import { ThemeRepositoryExistenceChecker } from "./theme-repository-existence-checker";

const THEME_ID = "019d6c17-1c08-7161-9358-fe4a116fa000";
const OTHER_THEME_ID = "019d6c17-1c08-7161-9358-fe4a116fa001";
const SPEED_ID = "019d6c17-1c08-7161-9358-fe4a116fa388";
const MCQ_ID = "019d6c17-1c08-7161-9358-fe4a116fa389";
const NOW = new Date(Date.UTC(2026, 11, 7, 10, 0, 0));
const STORED_UPDATE = "2026-12-02T08:00:00.000Z";
const urlOf = (id: string) => `/api/v1/questions/${id}`;

const hub = useUploadFixture();
let questions: SqliteQuestionRepository;

const speed: Question = {
    id: questionIdOf(SPEED_ID), type: "SPEED", theme_id: THEME_ID, title: "Quelle est la capitale de la France", correct_answer: "Paris",
    level: 3, time_limit: 30, points: 10, image_path: "/uploads/questions/speed.jpg", audio_path: null, created_at: "2026-12-01T10:00:00.000Z", last_updated_at: STORED_UPDATE
};
const mcq: Question = {
    id: questionIdOf(MCQ_ID), type: "MCQ", theme_id: THEME_ID, title: "Quelle est la capitale de la Suisse", choices: ["Berne", "Zurich", "Genève", "Bâle"], correct_answer: "Berne",
    level: 2, time_limit: 20, points: 5, image_path: null, audio_path: "/uploads/questions/mcq.wav", created_at: "2026-12-01T11:00:00.000Z", last_updated_at: null
};

function startServer(maxRequestsPerMinute?: number): Promise<void> {
    const clock = { now: () => NOW };
    return hub.start(clock, {
        maxRequestsPerMinute,
        questionRoute: {
            uuidValidator: new UuidFormatValidator(),
            questionService: new DefaultQuestionService(clock, { generate: vi.fn() }, questions, new ThemeRepositoryExistenceChecker(new SqliteThemeRepository(hub.database)), new UuidFormatValidator(), unusedQuestionUsage(), { removeMediaOf: vi.fn() })
        }
    });
}

beforeEach(() => {
    const themes = new SqliteThemeRepository(hub.database);
    for (const id of [THEME_ID, OTHER_THEME_ID]) {
        themes.insert({ id, name: `Theme ${id.slice(-3)}`, created_at: "2026-12-01T00:00:00.000Z", last_updated_at: null });
    }
    questions = new SqliteQuestionRepository(hub.database);
    questions.insert(speed);
    questions.insert(mcq);
});

const patch = (id: string, body: unknown, token: string | null = "admin") =>
    hub.server.inject({ method: "PATCH", url: urlOf(id), headers: { ...as(token), "content-type": "application/json" }, payload: JSON.stringify(body) });
const stored = (id: string) => questions.getById(questionIdOf(id));
const refusal = (error: string, message: string) => standardError(400, error, message);

describe("US-007/CA-1, CA-2 and CA-7 - A PATCH replaces the fields of the body and nothing else on the assembled hub", () => {
    beforeEach(() => startServer());

    it("CA-1 and CA-2: answers 200 with the patched question, written with last_updated_at at the clock and the other fields kept", async () => {
        const response = await patch(SPEED_ID, { level: 5, points: 40 });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ ...speed, level: 5, points: 40, last_updated_at: NOW.toISOString() });
        expect(stored(SPEED_ID)).toEqual(response.json());
    });

    it("CA-7: moves the question to another existing theme", async () => {
        const response = await patch(SPEED_ID, { theme_id: OTHER_THEME_ID });

        expect(response.statusCode).toBe(200);
        expect(stored(SPEED_ID)).toMatchObject({ theme_id: OTHER_THEME_ID });
    });

    it("CA-12: judges the correct_answer of an MCQ on the choices of the same body", async () => {
        const response = await patch(MCQ_ID, { choices: ["Lausanne", "Zurich", "Genève", "Bâle"], correct_answer: "Lausanne" });

        expect(response.statusCode).toBe(200);
        expect(stored(MCQ_ID)).toMatchObject({ choices: ["Lausanne", "Zurich", "Genève", "Bâle"], correct_answer: "Lausanne", last_updated_at: NOW.toISOString() });
    });

    it.each([
        ["CA-19: an empty body", SPEED_ID, {}],
        ["CA-16: the stored level", SPEED_ID, { level: 3 }],
        ["CA-16: the stored choices of an MCQ, which never had a last_updated_at", MCQ_ID, { choices: ["Berne", "Zurich", "Genève", "Bâle"], title: " Quelle est la capitale de la Suisse " }]
    ])("answers 200 with the question as stored, and writes nothing, for %s", async (_case, id, body) => {
        const before = stored(id);
        const update = vi.spyOn(questions, "update");

        const response = await patch(id, body);

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(before);
        expect(update).not.toHaveBeenCalled();
        expect(stored(id)).toEqual(before);
    });
});

describe("US-007/CA-3 to CA-6, CA-8, CA-11, CA-12, CA-17 and CA-18 - A PATCH is refused for what it carries on the assembled hub", () => {
    beforeEach(() => startServer());

    it.each([
        ["CA-3: a null title", SPEED_ID, { title: null }, refusal("VALIDATION_ERROR", "Question title must not be null.")],
        ["CA-4: null choices on an MCQ", MCQ_ID, { choices: null }, refusal("VALIDATION_ERROR", "Question choices must not be null.")],
        ["CA-5: the stored type", SPEED_ID, { type: "SPEED" }, refusal("TYPE_CHANGE_NOT_ALLOWED", "The type of an existing question cannot be changed.")],
        ["CA-6: an id", SPEED_ID, { id: SPEED_ID, level: 2 }, refusal("UNKNOWN_FIELDS", "Unknown field(s): id.")],
        ["a null image_path (the media have their own routes)", SPEED_ID, { image_path: null }, refusal("UNKNOWN_FIELDS", "Unknown field(s): image_path.")],
        ["an audio_path", MCQ_ID, { audio_path: "/uploads/questions/other.wav" }, refusal("UNKNOWN_FIELDS", "Unknown field(s): audio_path.")],
        ["CA-8: a theme of no theme", SPEED_ID, { theme_id: "019d6c17-0000-7000-8000-000000000000" }, refusal("INVALID_THEME", "The provided theme_id does not reference an existing theme.")],
        ["a malformed theme_id", SPEED_ID, { theme_id: "theme" }, refusal("INVALID_UUID", "The provided ID is not a valid UUID.")],
        ["CA-11: choices on a SPEED question", SPEED_ID, { choices: ["a", "b", "c", "d"] }, refusal("VALIDATION_ERROR", "Question choices must be absent for a SPEED question.")],
        ["CA-12: a correct_answer outside the choices", MCQ_ID, { correct_answer: "Paris" }, refusal("VALIDATION_ERROR", "Question correct_answer must match one of the choices (case-insensitive).")],
        ["the title of the other question", SPEED_ID, { title: "QUELLE EST LA CAPITALE DE LA SUISSE" }, standardError(409, "QUESTION_ALREADY_EXISTS", "A question with this title already exists.")]
    ])("refuses %s and leaves the question as it was", async (_case, id, body, error) => {
        const before = stored(id);

        const response = await patch(id, body);

        expect(response.statusCode).toBe(error.status);
        expect(response.json()).toEqual(error);
        expect(stored(id)).toEqual(before);
    });

    it("CA-17: answers 404 NOT_FOUND to an id of no question", async () => {
        const response = await patch("019d6c17-1c08-7161-9358-fe4a116fa999", { level: 2 });

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual(standardError(404, "NOT_FOUND", "The requested question was not found."));
    });

    it("answers 400 INVALID_UUID to a malformed id, then 400 INVALID_BODY to a body that is no object", async () => {
        const malformed = await patch("not-a-uuid", [1]);
        const noObject = await patch(SPEED_ID, [1]);

        expect(malformed.json()).toEqual(refusal("INVALID_UUID", "The provided ID is not a valid UUID."));
        expect(noObject.json()).toEqual(refusal("INVALID_BODY", "Request body must be a JSON object."));
    });

    it.each(["text/plain", "application/xml", "application/json; charset=latin1"])("CA-18: answers the native 415 to the content type %s", async (contentType) => {
        const response = await hub.server.inject({ method: "PATCH", url: urlOf(SPEED_ID), headers: { ...as("admin"), "content-type": contentType }, payload: "{\"level\":2}" });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(UNSUPPORTED_MEDIA_TYPE);
    });
});

describe("US-007/CA-20, CA-21 and CA-23 - The token, the role and the methods of the route on the assembled hub", () => {
    beforeEach(() => startServer());

    it("CA-20: answers 401 UNAUTHORIZED without token, and with a token the hub does not know", async () => {
        await expectUnauthorized(token => patch(SPEED_ID, { level: 2 }, token));
        expect(stored(SPEED_ID)).toEqual(speed);
    });

    it("CA-21: answers 403 FORBIDDEN to a player, who changes nothing", async () => {
        expectForbidden(await patch(SPEED_ID, { level: 2 }, "player"));
        expect(stored(SPEED_ID)).toEqual(speed);
    });

    it("CA-23: answers 405 METHOD_NOT_ALLOWED with the methods of the resource, PATCH among them", async () => {
        await expectMethodNotAllowed(hub.server, "POST", urlOf(SPEED_ID), "GET, PUT, PATCH, DELETE");
    });

    it("CA-23: answers 401 without token, then 405, to a PATCH on the list of the questions", async () => {
        await expectMethodNotAllowed(hub.server, "PATCH", "/api/v1/questions", "GET, POST");
    });
});

describe("US-007/CA-22 - A PATCH counts against the rate limit on the assembled hub", () => {
    beforeEach(() => startServer(3));

    it("answers the fourth request of a minute with 429 RATE_LIMIT_EXCEEDED and Retry-After 60", async () => {
        const accepted = [await patch(SPEED_ID, {}), await patch(SPEED_ID, {}), await patch(SPEED_ID, {})];
        const refused = await patch(SPEED_ID, {});

        expect(accepted.map(response => response.statusCode)).toEqual([200, 200, 200]);
        expect(refused.statusCode).toBe(429);
        expect(refused.headers["retry-after"]).toBe("60");
        expect(refused.json()).toEqual(RATE_LIMITED);
    });
});

describe("US-007/CA-24 - A failure of the database answers 500 without technical details on the assembled hub", () => {
    beforeEach(() => startServer());

    it("answers the standard 500 body", async () => {
        vi.spyOn(questions, "update").mockImplementation(() => { throw new Error("SQLITE_BUSY: database is locked"); });

        const response = await patch(SPEED_ID, { level: 5 });

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(INTERNAL_ERROR);
    });
});
