import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { MultipartPart } from "../test-support/multipart-payload";
import { as, expectForbidden, expectMethodNotAllowed, expectTokenAndRoleBefore415, expectUnauthorized, filesIn, INTERNAL_ERROR, RATE_LIMITED, standardError, UNSUPPORTED_MEDIA_TYPE, uploadInCapitalsTo, uploadTo, useUploadFixture, wavOf } from "../test-support/upload-hub";
import { SqliteThemeRepository } from "../themes/sqlite-theme-repository";
import { DefaultMediaService } from "./default-media-service";
import { DefaultQuestionService } from "./default-question-service";
import { PinoMediaReporter } from "./pino-media-reporter";
import { SqliteQuestionRepository } from "./sqlite-question-repository";
import { ThemeRepositoryExistenceChecker } from "./theme-repository-existence-checker";
import { unusedQuestionUsage } from "../test-support/question-usage-stub";

const THEME_ID = "019d6c17-1c08-7161-9358-fe4a116fa000";
const QUESTION_ID = "019d6c17-1c08-7161-9358-fe4a116fa388";
const NOW = new Date(Date.UTC(2026, 11, 7, 10, 0, 0));
const MEDIA_URL = `/api/v1/questions/${QUESTION_ID}/media`;
const IMAGE_FILE = `${QUESTION_ID}-image.jpg`;
const AUDIO_FILE = `${QUESTION_ID}-audio.wav`;
const IMAGE_PATH = `/uploads/questions/${IMAGE_FILE}`;
const AUDIO_PATH = `/uploads/questions/${AUDIO_FILE}`;
const TEN_MEBIBYTES = 10 * 1024 * 1024;
const jpegOf = (size: number, fill = 1) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size - 4, fill)]);
const image = (content: Buffer, contentType = "image/jpeg"): MultipartPart => ({ name: "file", value: content, filename: "photo", contentType });
const audio = (content: Buffer, contentType = "audio/wav"): MultipartPart => ({ name: "file", value: content, filename: "sound", contentType });
const type = (value: string): MultipartPart => ({ name: "type", value });
const fileNotFound: unknown = expect.stringContaining("ENOENT");

const hub = useUploadFixture();

function startServer(maxRequestsPerMinute?: number): Promise<void> {
    const questionRepository = new SqliteQuestionRepository(hub.database);
    const clock = { now: () => NOW };
    const mediaService = new DefaultMediaService(clock, questionRepository, hub.storage, new PinoMediaReporter(hub.logger));
    return hub.start(clock, {
        maxRequestsPerMinute,
        questionRoute: {
            uuidValidator: new UuidFormatValidator(),
            questionService: new DefaultQuestionService(clock, { generate: vi.fn() }, questionRepository, new ThemeRepositoryExistenceChecker(new SqliteThemeRepository(hub.database)), new UuidFormatValidator(), unusedQuestionUsage(), mediaService),
            mediaService
        }
    });
}

beforeEach(() => {
    new SqliteThemeRepository(hub.database).insert({ id: THEME_ID, name: "Theme parent", created_at: "2026-12-01T00:00:00.000Z", last_updated_at: null });
    new SqliteQuestionRepository(hub.database).insert({
        id: QUESTION_ID, type: "SPEED", theme_id: THEME_ID, title: "Quelle est la capitale de la France", correct_answer: "Paris",
        level: 3, time_limit: 30, points: 10, image_path: null, audio_path: null, created_at: "2026-12-01T10:00:00.000Z", last_updated_at: null
    });
});

const upload = (parts: MultipartPart[], token: string | null = "admin", url = MEDIA_URL) => uploadTo(hub.server, url, parts, token);
const remove = (kind: string, token: string | null = "admin") => hub.server.inject({ method: "DELETE", url: `${MEDIA_URL}/${kind}`, headers: as(token) });
const read = () => hub.server.inject({ method: "GET", url: `/api/v1/questions/${QUESTION_ID}`, headers: as("admin") });
const filesOnDisk = () => filesIn(hub.uploads);

describe("US-016/CA-1, CA-2, CA-5 and CA-22 - A media is uploaded to a question on the assembled hub", () => {
    beforeEach(() => startServer());

    it("CA-1 and CA-5: answers 200, writes the JPEG under <question uuid>-image.jpg and returns the path", async () => {
        const content = jpegOf(2048);

        const response = await upload([type("image"), image(content)]);

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ id: QUESTION_ID, image_path: IMAGE_PATH, audio_path: null, last_updated_at: NOW.toISOString() });
        expect(filesOnDisk()).toEqual([IMAGE_FILE]);
        expect(readFileSync(join(hub.uploads, IMAGE_FILE)).equals(content)).toBe(true);
    });

    it("CA-2 and CA-5: answers 200, writes the WAV under <question uuid>-audio.wav and returns the path", async () => {
        const content = wavOf(2048);

        const response = await upload([type("audio"), audio(content)]);

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ id: QUESTION_ID, image_path: null, audio_path: AUDIO_PATH, last_updated_at: NOW.toISOString() });
        expect(readFileSync(join(hub.uploads, AUDIO_FILE)).equals(content)).toBe(true);
    });

    it.each([
        ["an image announced as IMAGE/JPEG", "image", jpegOf(100), "image/jpeg", IMAGE_PATH],
        ["a WAV announced as AUDIO/WAV", "audio", wavOf(100), "audio/wav", AUDIO_PATH]
    ])("CA-9: accepts %s, the multipart parser lowering the announced type before the hub compares it", async (_name, kind, content, contentType, path) => {
        const response = await uploadInCapitalsTo(hub.server, MEDIA_URL, [type(kind), { name: "file", value: content, filename: "media", contentType }], contentType);

        expect(response.statusCode).toBe(200);
        expect(response.json()).toMatchObject({ [`${kind}_path`]: path });
    });

    it("CA-22: GET /api/v1/questions/:id returns the path of the image and of the audio that were uploaded", async () => {
        await upload([type("image"), image(jpegOf(100))]);
        await upload([audio(wavOf(100)), type("audio")]);

        const response = await read();

        expect(response.json()).toMatchObject({ id: QUESTION_ID, image_path: IMAGE_PATH, audio_path: AUDIO_PATH });
    });

    it("answers 200 to a file of exactly 10 MiB, stored whole", async () => {
        const response = await upload([type("image"), image(jpegOf(TEN_MEBIBYTES))]);

        expect(response.statusCode).toBe(200);
        expect(statSync(join(hub.uploads, IMAGE_FILE)).size).toBe(TEN_MEBIBYTES);
    });

    it("logs MEDIA_UPLOADED with the question, the type, the file, the MIME type and the size", async () => {
        await upload([type("image"), image(jpegOf(2048))]);

        expect(hub.logger.info).toHaveBeenCalledExactlyOnceWith({ event: "MEDIA_UPLOADED", question_id: QUESTION_ID, media_type: "image", filename: IMAGE_FILE, mime_type: "image/jpeg", size_bytes: 2048 });
    });
});

describe.each([
    ["image", IMAGE_FILE, IMAGE_PATH, "CA-3", jpegOf(300, 7), jpegOf(500, 9), image],
    ["audio", AUDIO_FILE, AUDIO_PATH, "CA-4", wavOf(300, 7), wavOf(500, 9), audio]
] as const)("US-016/CA-3 and CA-4 - A %s that the question has is replaced on the assembled hub", (kind, file, path, ca, first, second, part) => {
    beforeEach(() => startServer());

    it(`${ca}: puts the new file in place of the old one, answers 200 and keeps the path`, async () => {
        await upload([type(kind), part(first)]);

        const response = await upload([type(kind), part(second)]);

        expect(response.statusCode).toBe(200);
        expect(response.json()).toMatchObject({ [`${kind}_path`]: path });
        expect(filesOnDisk()).toEqual([file]);
        expect(readFileSync(join(hub.uploads, file)).equals(second)).toBe(true);
    });

    it(`${ca}: logs MEDIA_REPLACED, and no second MEDIA_UPLOADED`, async () => {
        await upload([type(kind), part(first)]);
        hub.logger.info.mockClear();

        await upload([type(kind), part(second)]);

        expect(hub.logger.info).toHaveBeenCalledExactlyOnceWith({ event: "MEDIA_REPLACED", question_id: QUESTION_ID, media_type: kind, old_filename: file, new_filename: file });
        expect(hub.logger.warn).not.toHaveBeenCalled();
    });

    it(`${ca} (decision #208): goes on when the old file is already absent from the disk, and logs MEDIA_REPLACED and nothing at WARN`, async () => {
        await upload([type(kind), part(first)]);
        rmSync(join(hub.uploads, file));
        hub.logger.info.mockClear();

        const response = await upload([type(kind), part(second)]);

        expect(response.statusCode).toBe(200);
        expect(readFileSync(join(hub.uploads, file)).equals(second)).toBe(true);
        expect(hub.logger.info).toHaveBeenCalledExactlyOnceWith({ event: "MEDIA_REPLACED", question_id: QUESTION_ID, media_type: kind, old_filename: file, new_filename: file });
        expect(hub.logger.warn).not.toHaveBeenCalled();
    });
});

describe.each([
    ["image", IMAGE_FILE, IMAGE_PATH, jpegOf(300, 7), jpegOf(500, 9), image],
    ["audio", AUDIO_FILE, AUDIO_PATH, wavOf(300, 7), wavOf(500, 9), audio]
] as const)("US-016/CA-3, CA-4 and CA-29 (decision #208) - A replacement of the %s that the disk refuses keeps the old one on the assembled hub", (kind, file, path, first, second, part) => {
    let full: boolean;

    beforeEach(() => {
        const disk = hub.storage;
        full = false;
        hub.storage = {
            write: (filename, content) => full ? Promise.reject(new Error("ENOSPC: no space left on device")) : disk.write(filename, content),
            remove: filename => disk.remove(filename)
        };
        return startServer();
    });

    it("answers the standard 500 body, keeps the old file and its path, and logs nothing more", async () => {
        await upload([type(kind), part(first)]);
        hub.logger.info.mockClear();
        full = true;

        const response = await upload([type(kind), part(second)]);

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(INTERNAL_ERROR);
        expect(filesOnDisk()).toEqual([file]);
        expect(readFileSync(join(hub.uploads, file)).equals(first)).toBe(true);
        expect((await read()).json()).toMatchObject({ [`${kind}_path`]: path, last_updated_at: NOW.toISOString() });
        expect(hub.logger.info).not.toHaveBeenCalled();
        expect(hub.logger.warn).not.toHaveBeenCalled();
    });
});

describe("US-016/CA-15 to CA-18, CA-23 and CA-20 - A media is deleted from a question on the assembled hub", () => {
    beforeEach(async () => {
        await startServer();
        await upload([type("image"), image(jpegOf(100))]);
        await upload([type("audio"), audio(wavOf(100))]);
    });

    it.each([
        ["image", "CA-15", IMAGE_FILE, AUDIO_FILE, { image_path: null, audio_path: AUDIO_PATH }],
        ["audio", "CA-16", AUDIO_FILE, IMAGE_FILE, { image_path: IMAGE_PATH, audio_path: null }]
    ] as const)("%s: %s answers 204, removes the file from the disk and gives null back by GET (CA-23), the other media being kept", async (kind, _ca, file, kept, paths) => {
        const response = await remove(kind);

        expect(response.statusCode).toBe(204);
        expect(response.body).toBe("");
        expect(filesOnDisk()).toEqual([kept]);
        expect((await read()).json()).toMatchObject(paths);
    });

    it.each([["image", "CA-17"], ["audio", "CA-18"]])("%s: %s answers 404 NOT_FOUND to a second deletion", async (kind) => {
        await remove(kind);

        const response = await remove(kind);

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual(standardError(404, "NOT_FOUND", "The question has no media of this type."));
    });

    it("CA-19: answers 400 VALIDATION_ERROR to a type that is neither image nor audio, and keeps the files", async () => {
        const response = await remove("video");

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({ error: "VALIDATION_ERROR" });
        expect(filesOnDisk()).toEqual([AUDIO_FILE, IMAGE_FILE]);
    });

    it("CA-20: answers 404 NOT_FOUND to a question that does not exist", async () => {
        const response = await hub.server.inject({ method: "DELETE", url: "/api/v1/questions/019d6c17-1c08-7161-9358-fe4a116fa999/media/image", headers: as("admin") });

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual(standardError(404, "NOT_FOUND", "The requested question was not found."));
    });

    it("goes on when the file is already absent from the disk, and logs MEDIA_DELETE_FILE_ERROR at WARN then MEDIA_DELETED", async () => {
        rmSync(join(hub.uploads, IMAGE_FILE));
        hub.logger.info.mockClear();

        const response = await remove("image");

        expect(response.statusCode).toBe(204);
        expect(hub.logger.warn).toHaveBeenCalledExactlyOnceWith({ event: "MEDIA_DELETE_FILE_ERROR", question_id: QUESTION_ID, media_type: "image", filename: IMAGE_FILE, error: fileNotFound });
        expect(hub.logger.info).toHaveBeenCalledExactlyOnceWith({ event: "MEDIA_DELETED", question_id: QUESTION_ID, media_type: "image", filename: IMAGE_FILE });
    });
});

const deleteQuestion = (token: string | null = "admin", id = QUESTION_ID) => hub.server.inject({ method: "DELETE", url: `/api/v1/questions/${id}`, headers: as(token) });

// The question has an image and an audio; the two uploads count against the rate limit.
const startWithImageAndAudio = async (maxRequestsPerMinute?: number) => {
    await startServer(maxRequestsPerMinute);
    await upload([type("image"), image(jpegOf(100))]);
    await upload([type("audio"), audio(wavOf(100))]);
    hub.logger.info.mockClear();
};

describe("US-005/CA-44 and CA-44b (decision #207) - A question that has media is deleted on the assembled hub", () => {
    beforeEach(() => startWithImageAndAudio());

    it("answers 204, removes the image and the audio from the disk, and logs MEDIA_DELETED for each and nothing at WARN", async () => {
        const response = await deleteQuestion();

        expect([response.statusCode, response.body]).toEqual([204, ""]);
        expect(filesOnDisk()).toEqual([]);
        expect(hub.logger.info).toHaveBeenCalledTimes(2);
        expect(hub.logger.info).toHaveBeenCalledWith({ event: "MEDIA_DELETED", question_id: QUESTION_ID, media_type: "image", filename: IMAGE_FILE });
        expect(hub.logger.info).toHaveBeenCalledWith({ event: "MEDIA_DELETED", question_id: QUESTION_ID, media_type: "audio", filename: AUDIO_FILE });
        expect(hub.logger.warn).not.toHaveBeenCalled();
    });

    it("answers 204 when a file is already absent from the disk, logs MEDIA_DELETE_FILE_ERROR at WARN and MEDIA_DELETED, and removes the other", async () => {
        rmSync(join(hub.uploads, IMAGE_FILE));

        const response = await deleteQuestion();

        expect(response.statusCode).toBe(204);
        expect(filesOnDisk()).toEqual([]);
        expect(hub.logger.warn).toHaveBeenCalledExactlyOnceWith({ event: "MEDIA_DELETE_FILE_ERROR", question_id: QUESTION_ID, media_type: "image", filename: IMAGE_FILE, error: fileNotFound });
        expect(hub.logger.info).toHaveBeenCalledWith({ event: "MEDIA_DELETED", question_id: QUESTION_ID, media_type: "image", filename: IMAGE_FILE });
        expect((await read()).statusCode).toBe(404);
    });

    it.each([
        ["400", "admin", "not-a-uuid"],
        ["401", null, QUESTION_ID],
        ["403", "player", QUESTION_ID]
    ])("answers %s to a refused deletion, and keeps the files and the question", async (status, token, id) => {
        const response = await deleteQuestion(token, id);

        expect(String(response.statusCode)).toBe(status);
        expect(filesOnDisk()).toEqual([AUDIO_FILE, IMAGE_FILE]);
        expect((await read()).statusCode).toBe(200);
        expect(hub.logger.info).not.toHaveBeenCalled();
    });
});

describe("US-005/CA-44b (decision #207) - A deletion beyond the rate limit keeps the media on the assembled hub", () => {
    beforeEach(() => startWithImageAndAudio(2));

    it("answers 429 to the deletion, and keeps the files and the question", async () => {
        const response = await deleteQuestion();

        expect(response.statusCode).toBe(429);
        expect(filesOnDisk()).toEqual([AUDIO_FILE, IMAGE_FILE]);
        expect(new SqliteQuestionRepository(hub.database).getById(QUESTION_ID)).toBeDefined();
        expect(hub.logger.info).not.toHaveBeenCalled();
    });
});

describe("US-005/CA-44b (decision #207) - A question without media is deleted on the assembled hub", () => {
    beforeEach(() => startServer());

    it("answers 204, touches no file of the disk and logs no media", async () => {
        writeFileSync(join(hub.uploads, "kept.jpg"), "kept");
        const removeFile = vi.spyOn(hub.storage, "remove");

        const response = await deleteQuestion();

        expect(response.statusCode).toBe(204);
        expect(removeFile).not.toHaveBeenCalled();
        expect(filesOnDisk()).toEqual(["kept.jpg"]);
        expect(hub.logger.info).not.toHaveBeenCalled();
        expect(hub.logger.warn).not.toHaveBeenCalled();
    });
});

describe("US-016/CA-9, CA-10, CA-11, CA-12 and CA-13 (decision #194) - A refused upload leaves the disk and the question as they were", () => {
    beforeEach(() => startServer());

    const refused = async (parts: MultipartPart[]) => {
        const response = await upload(parts);
        expect(filesOnDisk()).toEqual([]);
        expect((await read()).json()).toMatchObject({ image_path: null, audio_path: null, last_updated_at: null });
        return response;
    };

    it.each([
        ["CA-10: a PNG announced as image/png", [type("image"), image(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]), "image/png")]],
        ["CA-10: a GIF announced as image/gif", [type("image"), image(Buffer.from("GIF89a" + "x".repeat(20)), "image/gif")]],
        ["CA-10: an MP3 announced as audio/mpeg", [type("audio"), audio(Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0, 0, 0]), "audio/mpeg")]],
        ["CA-9: a WAV sent for the type image", [type("image"), image(wavOf(100), "audio/wav")]],
        ["CA-9: a JPEG sent for the type audio", [type("audio"), audio(jpegOf(100), "image/jpeg")]],
        ["a file that says image/jpeg but whose bytes are not those of a JPEG", [type("image"), image(Buffer.from("not a jpeg at all"))]],
        ["a file whose bytes are those of a JPEG but that says audio/wav, for the type image", [type("image"), image(jpegOf(100), "audio/wav")]]
    ])("%s answers 400 INVALID_MEDIA_TYPE", async (_name, parts) => {
        const response = await refused(parts);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(standardError(400, "INVALID_MEDIA_TYPE", "File MIME type is not allowed for the declared media type."));
    });

    it("CA-11: answers 413 FILE_TOO_LARGE to a file of 10 MiB and one byte", async () => {
        const response = await refused([type("image"), image(jpegOf(TEN_MEBIBYTES + 1))]);

        expect(response.statusCode).toBe(413);
        expect(response.json()).toEqual(standardError(413, "FILE_TOO_LARGE", "File size exceeds the 10MB limit."));
    });

    it("CA-12: answers 404 NOT_FOUND to a question that does not exist, and writes nothing", async () => {
        const response = await upload([type("image"), image(jpegOf(100))], "admin", "/api/v1/questions/019d6c17-1c08-7161-9358-fe4a116fa999/media");

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual(standardError(404, "NOT_FOUND", "The requested question was not found."));
        expect(filesOnDisk()).toEqual([]);
    });

    it("CA-13: answers 400 INVALID_UUID to an id that is not a UUID", async () => {
        const response = await upload([type("image"), image(jpegOf(100))], "admin", "/api/v1/questions/not-a-uuid/media");

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(standardError(400, "INVALID_UUID", "The provided ID is not a valid UUID."));
    });

    it("keeps the file that the question has when the replacement is refused", async () => {
        await upload([type("image"), image(jpegOf(100, 5))]);

        const response = await upload([type("image"), image(Buffer.from("not a jpeg"))]);

        expect(response.statusCode).toBe(400);
        expect(filesOnDisk()).toEqual([IMAGE_FILE]);
        expect(readFileSync(join(hub.uploads, IMAGE_FILE)).equals(jpegOf(100, 5))).toBe(true);
    });
});

describe("US-016/CA-14 and CA-6 to CA-8 (decision #198) - The body of an upload on the assembled hub", () => {
    beforeEach(() => startServer());

    it("CA-14: answers the native 415 FST_ERR_CTP_INVALID_MEDIA_TYPE to a JSON body", async () => {
        const response = await hub.server.inject({ method: "POST", url: MEDIA_URL, headers: { ...as("admin"), "content-type": "application/json" }, payload: JSON.stringify({ type: "image" }) });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(UNSUPPORTED_MEDIA_TYPE);
    });

    it("CA-14: answers the native 415 to a request without content type", async () => {
        const response = await hub.server.inject({ method: "POST", url: MEDIA_URL, headers: as("admin") });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(UNSUPPORTED_MEDIA_TYPE);
    });

    it.each([
        ["CA-6: file", [type("image")], "Media file is required."],
        ["CA-7: type", [image(jpegOf(100))], "Media type is required."],
        ["CA-8: a type of video", [type("video"), image(jpegOf(100))], "Media type must be image or audio."]
    ])("%s answers 400 VALIDATION_ERROR", async (_name, parts, message) => {
        const response = await upload(parts);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(standardError(400, "VALIDATION_ERROR", message));
    });
});

describe("US-016/CA-25 and CA-26 - The token and the role are judged before the body on the assembled hub", () => {
    beforeEach(() => startServer());

    const routes = [["POST", MEDIA_URL], ["DELETE", `${MEDIA_URL}/image`]] as const;
    const call = (method: "POST" | "DELETE", url: string, token: string | null) => method === "POST" ? upload([type("image"), image(jpegOf(100))], token, url) : hub.server.inject({ method, url, headers: as(token) });

    it.each(routes)("CA-25: answers 401 UNAUTHORIZED to a %s %s without token, with an invalid token, and writes nothing", async (method, url) => {
        await expectUnauthorized(token => call(method, url, token));
        expect(filesOnDisk()).toEqual([]);
    });

    it.each(routes)("CA-26: answers 403 FORBIDDEN to a %s %s from a player, and writes nothing", async (method, url) => {
        expectForbidden(await call(method, url, "player"));
        expect(filesOnDisk()).toEqual([]);
    });

    it("answers the 401 and the 403 to a JSON body before the 415", async () => {
        await expectTokenAndRoleBefore415(hub.server, MEDIA_URL);
    });
});

describe("US-016/CA-28 - A method that the media routes do not support answers 405 with Allow on the assembled hub", () => {
    beforeEach(() => startServer());

    it.each([
        ["GET", MEDIA_URL, "POST"], ["PUT", MEDIA_URL, "POST"], ["PATCH", MEDIA_URL, "POST"], ["DELETE", MEDIA_URL, "POST"],
        ["GET", `${MEDIA_URL}/image`, "DELETE"], ["POST", `${MEDIA_URL}/image`, "DELETE"], ["PUT", `${MEDIA_URL}/image`, "DELETE"], ["PATCH", `${MEDIA_URL}/audio`, "DELETE"]
    ])("answers 401 without token, then 405 METHOD_NOT_ALLOWED with Allow, to a %s %s", async (method, url, allow) => {
        await expectMethodNotAllowed(hub.server, method, url, allow);
    });
});

describe("US-016/CA-27 - The uploads and the deletions count against the rate limit on the assembled hub", () => {
    beforeEach(() => startServer(3));

    it("answers the fourth upload of a minute with 429 RATE_LIMIT_EXCEEDED and Retry-After 60", async () => {
        const answered = [];
        for (let attempt = 0; attempt < 4; attempt++) answered.push(await upload([type("image"), image(jpegOf(100))]));

        expect(answered.map(response => response.statusCode)).toEqual([200, 200, 200, 429]);
        expect(answered[3]?.headers["retry-after"]).toBe("60");
        expect(answered[3]?.json()).toEqual(RATE_LIMITED);
    });

    it("counts the deletions with the uploads", async () => {
        const answered = [await remove("image"), await remove("audio"), await remove("image"), await remove("image")];

        expect(answered.map(response => response.statusCode)).toEqual([404, 404, 404, 429]);
    });
});

describe("US-016/CA-29 - A failure of the disk answers 500 without technical details on the assembled hub", () => {
    beforeEach(async () => {
        hub.storage = { write: () => Promise.reject(new Error("EACCES: permission denied, open '/srv/uploads/questions/x'")), remove: () => Promise.resolve() };
        await startServer();
    });

    it("answers the standard 500 body, and leaves the question without a path", async () => {
        const response = await upload([type("image"), image(jpegOf(100))]);

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(INTERNAL_ERROR);
        expect((await read()).json()).toMatchObject({ image_path: null });
    });
});

describe("US-016 (directory of the hub.uploads) - A file written by the hub next to files that it does not know", () => {
    beforeEach(() => startServer());

    it("leaves the other files of the directory alone", async () => {
        writeFileSync(join(hub.uploads, "other-image.jpg"), "other");

        await upload([type("image"), image(jpegOf(100))]);
        await remove("image");

        expect(existsSync(join(hub.uploads, "other-image.jpg"))).toBe(true);
        expect(filesOnDisk()).toEqual(["other-image.jpg"]);
    });
});
