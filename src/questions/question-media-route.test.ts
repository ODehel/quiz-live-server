import { INTERNAL_ERROR_BODY } from "../test-support/internal-error-body";
import Fastify, { FastifyInstance, FastifyServerOptions } from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NotFoundError } from "../common/not-found-error";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { IGNORED_REQUEST_BODIES } from "../test-support/ignored-request-bodies";
import { multipartRequest, MultipartPart } from "../test-support/multipart-payload";
import { InvalidMediaTypeError } from "../common/invalid-media-type-error";
import { MediaNotFoundError } from "./media-not-found-error";
import { QuestionBeingPlayedError } from "./question-being-played-error";
import { MediaService } from "./media-service.interface";
import questionRoute from "./question-route";
import { Question } from "./question.interface";
import { questionIdOf } from "./question-id";

const QUESTION_ID = questionIdOf("019d6c17-1c08-7161-9358-fe4a116fa388");
const IMAGE_PATH = `/uploads/questions/${QUESTION_ID}-image.jpg`;
const UPLOAD_URL = `/api/v1/questions/${QUESTION_ID}/media`;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const WAV = Buffer.concat([Buffer.from("RIFF"), Buffer.from([4, 0, 0, 0]), Buffer.from("WAVE"), Buffer.from([1, 2, 3])]);
const TEN_MEBIBYTES = 10 * 1024 * 1024;
const question: Question = {
    id: QUESTION_ID, type: "SPEED", theme_id: "019d6c17-1c08-7161-9358-fe4a116fa000", title: "Quelle est la capitale de la France", correct_answer: "Paris",
    level: 3, time_limit: 30, points: 10, image_path: IMAGE_PATH, audio_path: null, created_at: "2026-12-01T10:00:00.000Z", last_updated_at: "2026-12-07T10:00:00.000Z"
};
const validationError = (message: string) => ({ status: 400, error: "VALIDATION_ERROR", message });
const unsupportedMediaType = { code: "FST_ERR_CTP_INVALID_MEDIA_TYPE", error: "Unsupported Media Type", message: "Unsupported Media Type", statusCode: 415 };
const invalidUuid = { status: 400, error: "INVALID_UUID", message: "The provided ID is not a valid UUID." };
const internalError = INTERNAL_ERROR_BODY;

let app: FastifyInstance;
let mediaService: MediaService;

function build(options: FastifyServerOptions = {}): FastifyInstance {
    const instance = Fastify(options);
    instance.register(questionRoute, {
        questionService: { createQuestion: vi.fn(), updateQuestion: vi.fn(), patchQuestion: vi.fn(), getQuestionById: vi.fn(), getAll: vi.fn(), deleteQuestion: vi.fn() },
        mediaService,
        uuidValidator: new UuidFormatValidator(),
        tokenValidator: { validateToken: vi.fn(), inspectToken: vi.fn() },
        tokenDecoder: { decode: vi.fn() },
        middleware: async () => { }
    });
    return instance;
}

beforeEach(() => {
    mediaService = { upload: vi.fn().mockResolvedValue(question), remove: vi.fn().mockResolvedValue(undefined) };
    app = build();
});

const image = (content: Buffer = JPEG): MultipartPart => ({ name: "file", value: content, filename: "image.jpg", contentType: "image/jpeg" });
const upload = async (parts: MultipartPart[], url = UPLOAD_URL) => app.inject({ method: "POST", url, ...await multipartRequest(parts) });

describe("US-016/CA-1 and CA-2 - A media is uploaded to a question", () => {
    it("answers 200 with the id, the two paths and the date of the update of the question after an image", async () => {
        const response = await upload([{ name: "type", value: "image" }, image()]);

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ id: QUESTION_ID, image_path: IMAGE_PATH, audio_path: null, last_updated_at: "2026-12-07T10:00:00.000Z" });
    });

    it("hands the question, the type, the announced MIME type and the bytes of the image to the service", async () => {
        await upload([{ name: "type", value: "image" }, image()]);

        expect(mediaService.upload).toHaveBeenCalledExactlyOnceWith(QUESTION_ID, "image", { mimeType: "image/jpeg", content: JPEG });
    });

    it("hands the audio to the service with the type audio", async () => {
        await upload([{ name: "type", value: "audio" }, { name: "file", value: WAV, filename: "audio.wav", contentType: "audio/wav" }]);

        expect(mediaService.upload).toHaveBeenCalledExactlyOnceWith(QUESTION_ID, "audio", { mimeType: "audio/wav", content: WAV });
    });

    it("answers with the paths that the service returns", async () => {
        vi.mocked(mediaService.upload).mockResolvedValue({ ...question, image_path: null, audio_path: `/uploads/questions/${QUESTION_ID}-audio.wav` });

        const response = await upload([{ name: "type", value: "audio" }, { name: "file", value: WAV, filename: "a.wav", contentType: "audio/wav" }]);

        expect(response.json()).toMatchObject({ image_path: null, audio_path: `/uploads/questions/${QUESTION_ID}-audio.wav` });
    });

    it("accepts the field type after the file (the order of the parts is free)", async () => {
        const response = await upload([image(), { name: "type", value: "image" }]);

        expect(response.statusCode).toBe(200);
        expect(mediaService.upload).toHaveBeenCalledExactlyOnceWith(QUESTION_ID, "image", { mimeType: "image/jpeg", content: JPEG });
    });

    it("ignores a field that it does not know", async () => {
        const response = await upload([{ name: "type", value: "image" }, { name: "comment", value: "hello" }, image()]);

        expect(response.statusCode).toBe(200);
    });

    it("hands the service the type announced by the part, whatever the file name", async () => {
        await upload([{ name: "type", value: "image" }, { name: "file", value: JPEG, filename: "photo.png", contentType: "image/png" }]);

        expect(mediaService.upload).toHaveBeenCalledExactlyOnceWith(QUESTION_ID, "image", { mimeType: "image/png", content: JPEG });
    });
});

describe("US-016/CA-6, CA-7 and CA-8 - The fields of the upload are judged before the service is called", () => {
    it("CA-6: answers 400 VALIDATION_ERROR when the field file is absent", async () => {
        const response = await upload([{ name: "type", value: "image" }]);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(validationError("Media file is required."));
        expect(mediaService.upload).not.toHaveBeenCalled();
    });

    it("CA-6: takes the field file for absent when it is a text field and not a file", async () => {
        const response = await upload([{ name: "type", value: "image" }, { name: "file", value: "not a file" }]);

        expect(response.json()).toEqual(validationError("Media file is required."));
        expect(mediaService.upload).not.toHaveBeenCalled();
    });

    it("CA-7: answers 400 VALIDATION_ERROR when the field type is absent", async () => {
        const response = await upload([image()]);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(validationError("Media type is required."));
        expect(mediaService.upload).not.toHaveBeenCalled();
    });

    it("CA-7: takes the field type for absent when it is a file and not a text field", async () => {
        const response = await upload([{ name: "type", value: "image", filename: "type.txt", contentType: "text/plain" }, { name: "x", value: "y" }]);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(validationError("Media type is required."));
        expect(mediaService.upload).not.toHaveBeenCalled();
    });

    it.each(["video", "Image", "AUDIO", "", " image", "image "])("CA-8: answers 400 VALIDATION_ERROR when the field type is %j", async (value) => {
        const response = await upload([{ name: "type", value }, image()]);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(validationError("Media type must be image or audio."));
        expect(mediaService.upload).not.toHaveBeenCalled();
    });

    it("CA-8: answers 400 VALIDATION_ERROR when the field type is given twice", async () => {
        const response = await upload([{ name: "type", value: "image" }, { name: "type", value: "audio" }, image()]);

        expect(response.json()).toEqual(validationError("Media type must be image or audio."));
        expect(mediaService.upload).not.toHaveBeenCalled();
    });

    it("answers 400 VALIDATION_ERROR when the field file is given twice (one file only)", async () => {
        const response = await upload([{ name: "type", value: "image" }, image(), image()]);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(validationError("Only one file can be uploaded."));
        expect(mediaService.upload).not.toHaveBeenCalled();
    });

    it("names the type that is wrong before the file that is missing (decision #10)", async () => {
        const response = await upload([{ name: "type", value: "video" }]);

        expect(response.json()).toEqual(validationError("Media type must be image or audio."));
    });

    it("names the missing type before the missing file", async () => {
        const response = await upload([{ name: "other", value: "x" }]);

        expect(response.json()).toEqual(validationError("Media type is required."));
    });
});

describe("US-016/CA-9 and CA-10 (decision #194) - A file that does not fit the type is refused", () => {
    it("answers 400 INVALID_MEDIA_TYPE when the service refuses the type of the file", async () => {
        vi.mocked(mediaService.upload).mockRejectedValue(new InvalidMediaTypeError());

        const response = await upload([{ name: "type", value: "image" }, { name: "file", value: WAV, filename: "a.wav", contentType: "audio/wav" }]);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: "INVALID_MEDIA_TYPE", message: "File MIME type is not allowed for the declared media type." });
    });
});

describe("US-016/CA-11 - A file over 10 MiB is refused with FILE_TOO_LARGE", () => {
    it("answers 413 FILE_TOO_LARGE for a file of 10 MiB and one byte, and does not call the service", async () => {
        const response = await upload([{ name: "type", value: "image" }, image(Buffer.alloc(TEN_MEBIBYTES + 1))]);

        expect(response.statusCode).toBe(413);
        expect(response.json()).toEqual({ status: 413, error: "FILE_TOO_LARGE", message: "File size exceeds the 10MB limit." });
        expect(mediaService.upload).not.toHaveBeenCalled();
    });

    it("hands the service a file of exactly 10 MiB", async () => {
        const response = await upload([{ name: "type", value: "image" }, image(Buffer.alloc(TEN_MEBIBYTES))]);

        expect(response.statusCode).toBe(200);
        expect(vi.mocked(mediaService.upload).mock.calls[0]?.[2].content.length).toBe(TEN_MEBIBYTES);
    });

    it("answers 413 FILE_TOO_LARGE when the file is the second part", async () => {
        const response = await upload([image(Buffer.alloc(TEN_MEBIBYTES + 1)), { name: "type", value: "image" }]);

        expect(response.statusCode).toBe(413);
        expect(response.json()).toMatchObject({ error: "FILE_TOO_LARGE" });
    });
});

describe("US-016/CA-12 - The question of an upload must exist", () => {
    it("answers 404 NOT_FOUND when the service does not find the question", async () => {
        vi.mocked(mediaService.upload).mockRejectedValue(new NotFoundError());

        const response = await upload([{ name: "type", value: "image" }, image()]);

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({ status: 404, error: "NOT_FOUND", message: "The requested question was not found." });
    });
});

describe("US-016/CA-14a and CA-21a - The media of a question of the quiz of the active game are not changed", () => {
    it.each([
        ["an upload", () => upload([{ name: "type", value: "image" }, image()])],
        ["a deletion", () => app.inject({ method: "DELETE", url: `${UPLOAD_URL}/image` })]
    ])("answers 409 QUESTION_IN_GAME to %s that the service refuses", async (_case, send) => {
        vi.mocked(mediaService.upload).mockRejectedValue(new QuestionBeingPlayedError());
        vi.mocked(mediaService.remove).mockRejectedValue(new QuestionBeingPlayedError());

        const response = await send();

        expect(response.statusCode).toBe(409);
        expect(response.json()).toEqual({ status: 409, error: "QUESTION_IN_GAME", message: "Cannot update this question: it belongs to the quiz of an active game." });
    });
});

describe("US-016/CA-13 - The id of the question of an upload must be a UUID", () => {
    it.each(["not-a-uuid", "42", "019d6c17-1c08-7161-9358-fe4a116fa38"])("answers 400 INVALID_UUID for the id %j, before the body is read", async (id) => {
        const response = await upload([{ name: "type", value: "image" }, image()], `/api/v1/questions/${id}/media`);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidUuid);
        expect(mediaService.upload).not.toHaveBeenCalled();
    });

    it("answers INVALID_UUID, and not the 413, to a malformed id with a file that is too large", async () => {
        const response = await upload([{ name: "type", value: "image" }, image(Buffer.alloc(TEN_MEBIBYTES + 1))], "/api/v1/questions/not-a-uuid/media");

        expect(response.json()).toEqual(invalidUuid);
    });
});

describe("US-016/CA-14 (decision #198) - The upload requires multipart/form-data, refused with the native 415 FST_ERR_CTP_INVALID_MEDIA_TYPE", () => {
    it.each([
        ["application/json", "application/json", "{}"],
        ["text/plain", "text/plain", "type=image"],
        ["application/x-www-form-urlencoded", "application/x-www-form-urlencoded", "type=image"],
        ["multipart/mixed with a boundary", "multipart/mixed; boundary=abc", "--abc--"],
        ["multipart/form-data without a boundary", "multipart/form-data", "--abc--"],
        ["multipart/form-data-extra with a boundary", "multipart/form-data-extra; boundary=abc", "--abc--"],
        ["no content type", undefined, "type=image"]
    ])("answers the native 415 to a request of type %s, and does not call the service", async (_name, contentType, payload) => {
        const response = await app.inject({ method: "POST", url: UPLOAD_URL, headers: contentType === undefined ? {} : { "content-type": contentType }, payload });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(unsupportedMediaType);
        expect(mediaService.upload).not.toHaveBeenCalled();
    });

    it.each(["multipart/form-data; boundary=abc", "MULTIPART/FORM-DATA; boundary=abc", "multipart/form-data ; boundary=abc", "multipart/form-data; charset=utf-8; boundary=abc"])("does not refuse the content type %s", async (contentType) => {
        const response = await app.inject({ method: "POST", url: UPLOAD_URL, headers: { "content-type": contentType }, payload: "--abc--\r\n" });

        expect(response.statusCode).not.toBe(415);
    });

    it("answers the 415 before the INVALID_UUID", async () => {
        const response = await app.inject({ method: "POST", url: "/api/v1/questions/not-a-uuid/media", headers: { "content-type": "application/json" }, payload: "{}" });

        expect(response.statusCode).toBe(415);
    });
});

describe("US-016/CA-15 and CA-16 - A media is deleted from a question", () => {
    it.each(["image", "audio"])("answers 204 with no body and asks the service to remove the %s", async (type) => {
        const response = await app.inject({ method: "DELETE", url: `${UPLOAD_URL}/${type}` });

        expect(response.statusCode).toBe(204);
        expect(response.body).toBe("");
        expect(mediaService.remove).toHaveBeenCalledExactlyOnceWith(QUESTION_ID, type);
    });

    it.each(IGNORED_REQUEST_BODIES)("answers 204 with %s, and reads nothing of it", async (_label, init) => {
        const response = await app.inject({ method: "DELETE", url: `${UPLOAD_URL}/image`, ...init });

        expect(response.statusCode).toBe(204);
        expect(mediaService.remove).toHaveBeenCalledExactlyOnceWith(QUESTION_ID, "image");
    });
});

describe("US-016/CA-17 and CA-18 - A media that the question does not have is not deleted", () => {
    it.each(["image", "audio"])("answers 404 NOT_FOUND when the question has no %s", async (type) => {
        vi.mocked(mediaService.remove).mockRejectedValue(new MediaNotFoundError());

        const response = await app.inject({ method: "DELETE", url: `${UPLOAD_URL}/${type}` });

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({ status: 404, error: "NOT_FOUND", message: "The question has no media of this type." });
    });
});

describe("US-016/CA-19, CA-20 and CA-21 - The path of a deletion is judged before the service is called", () => {
    it.each(["video", "Image", "AUDIO", "image.jpg", "%20"])("CA-19: answers 400 VALIDATION_ERROR for the type %j", async (type) => {
        const response = await app.inject({ method: "DELETE", url: `${UPLOAD_URL}/${type}` });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(validationError("Media type must be image or audio."));
        expect(mediaService.remove).not.toHaveBeenCalled();
    });

    it("CA-20: answers 404 NOT_FOUND when the service does not find the question", async () => {
        vi.mocked(mediaService.remove).mockRejectedValue(new NotFoundError());

        const response = await app.inject({ method: "DELETE", url: `${UPLOAD_URL}/image` });

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({ status: 404, error: "NOT_FOUND", message: "The requested question was not found." });
    });

    it.each(["not-a-uuid", "42"])("CA-21: answers 400 INVALID_UUID for the id %j", async (id) => {
        const response = await app.inject({ method: "DELETE", url: `/api/v1/questions/${id}/media/image` });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidUuid);
        expect(mediaService.remove).not.toHaveBeenCalled();
    });

    it("CA-21: names the id before the type", async () => {
        const response = await app.inject({ method: "DELETE", url: "/api/v1/questions/not-a-uuid/media/video" });

        expect(response.json()).toEqual(invalidUuid);
    });

    it("CA-29: answers the standard 500 body to an unexpected error", async () => {
        vi.mocked(mediaService.remove).mockRejectedValue(new Error("SQLITE_BUSY: database is locked"));

        const response = await app.inject({ method: "DELETE", url: `${UPLOAD_URL}/image` });

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(internalError);
    });
});

describe("US-016/CA-29 - A route of the media logs the unexpected error at ERROR, and answers a client error with the native body", () => {
    let logs: Record<string, unknown>[];
    const technicalError = new Error("SQLITE_BUSY: database is locked");
    const errorLines = () => logs.filter(line => line.level === 50 && JSON.stringify(line).includes(JSON.stringify(technicalError.stack).slice(1, -1)));

    beforeEach(() => {
        logs = [];
        app = build({ logger: { level: "info", stream: { write: (line: string) => { logs.push(JSON.parse(line) as Record<string, unknown>); } } } });
    });

    it("logs the error of an upload once, at ERROR, with its stack", async () => {
        vi.mocked(mediaService.upload).mockRejectedValue(technicalError);

        await upload([{ name: "type", value: "image" }, image()]);

        expect(errorLines()).toHaveLength(1);
    });

    it("logs the error of a deletion once, at ERROR, with its stack", async () => {
        vi.mocked(mediaService.remove).mockRejectedValue(technicalError);

        await app.inject({ method: "DELETE", url: `${UPLOAD_URL}/image` });

        expect(errorLines()).toHaveLength(1);
    });

    it("logs no ERROR line for the refusals of the client", async () => {
        await upload([{ name: "type", value: "video" }, image()]);
        await app.inject({ method: "POST", url: UPLOAD_URL, headers: { "content-type": "application/json" }, payload: "{}" });

        expect(logs.filter(line => line.level === 50)).toEqual([]);
    });

    it.each([400, 413, 499])("leaves the answer of Fastify to an error whose statusCode is %i", async (statusCode) => {
        vi.mocked(mediaService.upload).mockRejectedValue(Object.assign(new Error("client error"), { statusCode }));

        const response = await upload([{ name: "type", value: "image" }, image()]);

        expect(response.statusCode).toBe(statusCode);
        expect(response.json()).toMatchObject({ statusCode, message: "client error" });
    });

    it.each([undefined, 399, 500, 503])("CA-29: answers the standard 500 body to an error whose statusCode is %s, without its message", async (statusCode) => {
        vi.mocked(mediaService.upload).mockRejectedValue(Object.assign(new Error("technical detail"), { statusCode }));

        const response = await upload([{ name: "type", value: "image" }, image()]);

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(internalError);
    });

    it("reads the status of an error that carries it as `status`, as the rate limit does", async () => {
        vi.mocked(mediaService.upload).mockRejectedValue(Object.assign(new Error("limited"), { status: 429 }));

        const response = await upload([{ name: "type", value: "image" }, image()]);

        expect(response.statusCode).toBe(429);
    });
});
