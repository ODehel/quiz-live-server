import Database from "better-sqlite3";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MediaStorage } from "../common/media-storage.interface";
import { DiskMediaStorage } from "../infrastructure/disk-media-storage";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { QuizServer } from "../quiz-server";
import { buildHub, freePort } from "../test-support/assembled-hub";
import { multipartRequest, MultipartPart } from "../test-support/multipart-payload";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "../websocket/connection-registry";
import { DefaultSoundService } from "./default-sound-service";
import { PinoSoundReporter } from "./pino-sound-reporter";
import { SqliteSoundRepository } from "./sqlite-sound-repository";

// The routes of the jingles on the whole hub (real service, real repository on an in-memory database, real disk), asked as an administrator would.
const SOUNDS_URL = "/api/v1/sounds";
const FIRST_ID = "019d9a00-0000-7000-8000-000000000001";
const NOW = new Date(Date.UTC(2026, 11, 9, 10, 0, 0));
const wavOf = (size: number, fill = 2) => Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WAVE"), Buffer.alloc(size - 12, fill)]);
const file = (content: Buffer, contentType = "audio/wav", filename = "jingle.mp3"): MultipartPart => ({ name: "file", value: content, filename, contentType });
const name = (value: string): MultipartPart => ({ name: "name", value });

let database: Database.Database;
let uploads: string;
let server: QuizServer;
let logger: { info: ReturnType<typeof vi.fn>, warn: ReturnType<typeof vi.fn> };
let storage: MediaStorage;
let ids: string[];

async function startServer(maxRequestsPerMinute?: number): Promise<void> {
    const clock = { now: () => NOW };
    const generated = [...ids];
    server = buildHub({
        database, port: await freePort(), clock, registry: new ConnectionRegistry(clock), scheduler: { schedule: () => ({ cancel: () => { } }) }, uuids: { generate: () => "019d9a00-0000-7000-8000-0000000000ff" },
        roles: { admin: UserRole.ADMIN, player: UserRole.PLAYER }, participantResolver: { resolve: () => Promise.reject(new Error("no ws")) }, buzzerUsernames: { usernameOf: sub => Promise.resolve(sub) },
        maxRequestsPerMinute,
        soundRoute: {
            uuidValidator: new UuidFormatValidator(),
            soundService: new DefaultSoundService(clock, { generate: () => generated.shift() ?? "" }, new SqliteSoundRepository(database), storage, new PinoSoundReporter(logger as unknown as pino.Logger))
        }
    });
    await server.start();
}

beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => { });
    database = new Database(":memory:");
    uploads = mkdtempSync(join(tmpdir(), "quiz-sounds-hub-"));
    storage = new DiskMediaStorage(uploads);
    logger = { info: vi.fn(), warn: vi.fn() };
    ids = [FIRST_ID, "019d9a00-0000-7000-8000-000000000002", "019d9a00-0000-7000-8000-000000000003", "019d9a00-0000-7000-8000-000000000004"];
});

afterEach(async () => {
    await server.stop();
    database.close();
    rmSync(uploads, { recursive: true, force: true });
    vi.restoreAllMocks();
});

// A null token is a request without token.
const as = (token: string | null) => token === null ? {} : { authorization: `Bearer ${token}` };
const upload = async (parts: MultipartPart[], token: string | null = "admin", url = SOUNDS_URL) => {
    const { headers, payload } = await multipartRequest(parts);
    return server.inject({ method: "POST", url, headers: { ...as(token), ...headers }, payload });
};
const filesOnDisk = () => readdirSync(uploads).sort();

describe("US-017/CA-1 and CA-2 - A jingle is uploaded on the assembled hub", () => {
    beforeEach(() => startServer());

    it("CA-1: answers 201 with the jingle, its file named after its id, its relative url and its date", async () => {
        const response = await upload([name("Générique intro"), file(wavOf(2048))]);

        expect(response.statusCode).toBe(201);
        expect(response.json()).toEqual({ id: FIRST_ID, name: "Générique intro", filename: `${FIRST_ID}.wav`, url: `/uploads/sounds/${FIRST_ID}.wav`, created_at: NOW.toISOString() });
    });

    it("CA-2: writes the bytes under <sound uuid>.wav, whatever the name of the file sent", async () => {
        const content = wavOf(2048);

        await upload([file(content, "audio/wav", "../../jingle.mp3"), name("Générique intro")]);

        expect(filesOnDisk()).toEqual([`${FIRST_ID}.wav`]);
        expect(readFileSync(join(uploads, `${FIRST_ID}.wav`)).equals(content)).toBe(true);
    });

    it("logs SOUND_UPLOADED with the jingle, its name, its file and its size", async () => {
        await upload([name("Générique intro"), file(wavOf(2048))]);

        expect(logger.info).toHaveBeenCalledExactlyOnceWith({ event: "SOUND_UPLOADED", sound_id: FIRST_ID, name: "Générique intro", filename: `${FIRST_ID}.wav`, size_bytes: 2048 });
    });
});

const TEN_MEBIBYTES = 10 * 1024 * 1024;
const standardError = (status: number, error: string, message: string) => ({ status, error, message });
const validationError = (message: string) => standardError(400, "VALIDATION_ERROR", message);
const INVALID_NAME = "Sound name must be 1 to 100 characters.";

describe("US-017/CA-3 and CA-4 - The name of a jingle is normalised, then judged by its length on the assembled hub", () => {
    beforeEach(() => startServer());

    it("CA-3: stores and answers the name trimmed, its runs of blanks collapsed to one space", async () => {
        const response = await upload([name("  Générique \t  intro\n "), file(wavOf(100))]);

        expect(response.statusCode).toBe(201);
        expect(response.json()).toMatchObject({ name: "Générique intro" });
    });

    it.each([
        ["one character", "A"],
        ["100 characters", "a".repeat(100)],
        ["100 characters once normalised", `  ${"a".repeat(50)}   ${"b".repeat(49)}  `],
        ["100 characters outside the basic plane, counted as characters", "🎵".repeat(100)]
    ])("CA-4: accepts a name of %s", async (_name, value) => {
        const response = await upload([name(value), file(wavOf(100))]);

        expect(response.statusCode).toBe(201);
    });

    it.each([
        ["an empty name", ""],
        ["a name of blanks only", " \t \n "],
        ["a name of 101 characters", "a".repeat(101)],
        ["a name of 101 characters outside the basic plane", "🎵".repeat(101)]
    ])("CA-4: answers 400 VALIDATION_ERROR to %s, and writes nothing", async (_name, value) => {
        const response = await upload([name(value), file(wavOf(100))]);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(validationError(INVALID_NAME));
        expect(filesOnDisk()).toEqual([]);
    });

    it("CA-4: answers 400 VALIDATION_ERROR to a name given twice", async () => {
        const response = await upload([name("Générique intro"), name("Applaudissements"), file(wavOf(100))]);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(validationError(INVALID_NAME));
    });
});

describe("US-017/CA-5 and CA-6 - The parts of the multipart body on the assembled hub", () => {
    beforeEach(() => startServer());

    it.each([
        ["CA-6: no name", [file(wavOf(100))], "Sound name is required."],
        ["CA-6: a name sent as a file", [{ name: "name", value: "Générique intro", filename: "name.txt", contentType: "text/plain" }], "Sound name is required."],
        ["CA-5: no file", [name("Générique intro")], "Sound file is required."],
        ["CA-5: a file sent without a filename", [name("Générique intro"), { name: "file", value: "RIFF" }], "Sound file is required."],
        ["CA-5: a second file", [name("Générique intro"), file(wavOf(100)), { name: "other", value: wavOf(100), filename: "b.wav", contentType: "audio/wav" }], "Only one file can be uploaded."],
        ["an invalid name before a missing file", [name("  ")], INVALID_NAME],
        ["a missing name before a missing file", [{ name: "title", value: "Générique intro" }], "Sound name is required."]
    ] as [string, MultipartPart[], string][])("%s answers 400 VALIDATION_ERROR, and writes nothing", async (_name, parts, message) => {
        const response = await upload(parts);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(validationError(message));
        expect(filesOnDisk()).toEqual([]);
    });

    it("CA-5: ignores an unknown field, and accepts the file before the name", async () => {
        const response = await upload([file(wavOf(100)), { name: "comment", value: "pour la mi-temps" }, name("Générique intro")]);

        expect(response.statusCode).toBe(201);
    });
});

describe("US-017/CA-7 and CA-8 - The format and the size of the file on the assembled hub", () => {
    beforeEach(() => startServer());

    it.each([
        ["a WAV announced as audio/x-wav", file(wavOf(100), "audio/x-wav")],
        ["a WAV announced as audio/wave", file(wavOf(100), "audio/wave")],
        ["an MP3 announced as audio/mpeg", file(Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0, 0, 0]), "audio/mpeg")],
        ["an OGG announced as audio/wav", file(Buffer.from("OggS" + "\0".repeat(20)), "audio/wav")],
        ["a JPEG announced as audio/wav", file(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]), "audio/wav")]
    ])("CA-7: answers 400 INVALID_MEDIA_TYPE to %s, and writes nothing", async (_name, part) => {
        const response = await upload([name("Générique intro"), part]);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(standardError(400, "INVALID_MEDIA_TYPE", "File MIME type is not allowed for the declared media type."));
        expect(filesOnDisk()).toEqual([]);
    });

    it("CA-8: accepts a file of exactly 10 MiB, stored whole", async () => {
        const response = await upload([name("Générique intro"), file(wavOf(TEN_MEBIBYTES))]);

        expect(response.statusCode).toBe(201);
        expect(readFileSync(join(uploads, `${FIRST_ID}.wav`)).length).toBe(TEN_MEBIBYTES);
    });

    it("CA-8: answers 413 FILE_TOO_LARGE to a file of 10 MiB and one byte, before the name is judged, and writes nothing", async () => {
        const response = await upload([file(wavOf(TEN_MEBIBYTES + 1))]);

        expect(response.statusCode).toBe(413);
        expect(response.json()).toEqual(standardError(413, "FILE_TOO_LARGE", "File size exceeds the 10MB limit."));
        expect(filesOnDisk()).toEqual([]);
    });
});

describe("US-017/CA-9 - A name taken by a jingle on the assembled hub", () => {
    beforeEach(async () => {
        await startServer();
        await upload([name("Générique intro"), file(wavOf(100))]);
    });

    it.each(["Générique intro", "générique INTRO", "  Générique   intro "])("answers 409 SOUND_ALREADY_EXISTS to %j, and writes nothing more", async (value) => {
        const response = await upload([name(value), file(wavOf(100))]);

        expect(response.statusCode).toBe(409);
        expect(response.json()).toEqual(standardError(409, "SOUND_ALREADY_EXISTS", "A sound with this name already exists."));
        expect(filesOnDisk()).toEqual([`${FIRST_ID}.wav`]);
    });

    it("accepts the name whose non-ASCII letters differ in case", async () => {
        const response = await upload([name("GÉNÉRIQUE INTRO"), file(wavOf(100))]);

        expect(response.statusCode).toBe(201);
    });
});

describe("US-017/CA-10 - A body that is not multipart/form-data with a boundary on the assembled hub", () => {
    beforeEach(() => startServer());

    const unsupportedMediaType = { code: "FST_ERR_CTP_INVALID_MEDIA_TYPE", error: "Unsupported Media Type", message: "Unsupported Media Type", statusCode: 415 };

    it.each([
        ["application/json", JSON.stringify({ name: "Générique intro" })],
        ["text/plain", "Générique intro"],
        ["application/x-www-form-urlencoded", "name=G%C3%A9n%C3%A9rique"],
        ["multipart/mixed; boundary=abc", "--abc--"],
        ["multipart/form-data", "--abc--"]
    ])("answers the native 415 FST_ERR_CTP_INVALID_MEDIA_TYPE to %s", async (contentType, payload) => {
        const response = await server.inject({ method: "POST", url: SOUNDS_URL, headers: { ...as("admin"), "content-type": contentType }, payload });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(unsupportedMediaType);
    });

    it("answers the native 415 to a request without content type", async () => {
        const response = await server.inject({ method: "POST", url: SOUNDS_URL, headers: as("admin") });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(unsupportedMediaType);
    });
});

const SECOND_ID = "019d9a00-0000-7000-8000-000000000002";
const UNKNOWN_ID = "018e4f5a-0000-0000-0000-000000000000";
const resource = (id: string, soundName: string) => ({ id, name: soundName, filename: `${id}.wav`, url: `/uploads/sounds/${id}.wav`, created_at: NOW.toISOString() });
const NOT_FOUND = standardError(404, "NOT_FOUND", "The requested sound was not found.");
const fileNotFound: unknown = expect.stringContaining("ENOENT");
const INVALID_UUID = standardError(400, "INVALID_UUID", "The provided ID is not a valid UUID.");
const call = (method: "GET" | "DELETE", url: string, token: string | null = "admin") => server.inject({ method, url, headers: as(token) });

describe("US-017/CA-11 to CA-14 - The jingles are listed by page on the assembled hub", () => {
    beforeEach(() => startServer());

    it("CA-14: answers 200 with no jingle and no page when there is none", async () => {
        const response = await call("GET", SOUNDS_URL);

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ data: [], page: 1, limit: 20, total: 0, total_pages: 0 });
    });

    it("CA-11 and CA-12: answers 200 with the jingles, the latest id first at the same date, and the metadata", async () => {
        await upload([name("Générique intro"), file(wavOf(100))]);
        await upload([name("Applaudissements"), file(wavOf(100))]);

        const response = await call("GET", SOUNDS_URL);

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ data: [resource(SECOND_ID, "Applaudissements"), resource(FIRST_ID, "Générique intro")], page: 1, limit: 20, total: 2, total_pages: 1 });
    });

    it("CA-12: answers 200 with no jingle, and the real total, to a page past the last one", async () => {
        await upload([name("Générique intro"), file(wavOf(100))]);

        const response = await call("GET", `${SOUNDS_URL}?page=3&limit=5`);

        expect(response.json()).toEqual({ data: [], page: 3, limit: 5, total: 1, total_pages: 1 });
    });

    it.each(["page=0", "page=-1", "page=A", "limit=0", "limit=101", "limit=abc"])("CA-13: answers 400 INVALID_PAGINATION to ?%s", async (query) => {
        const response = await call("GET", `${SOUNDS_URL}?${query}`);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(standardError(400, "INVALID_PAGINATION", "Invalid pagination parameters."));
    });
});

describe("US-017/CA-15 to CA-17 - A jingle is read by its id on the assembled hub", () => {
    beforeEach(async () => {
        await startServer();
        await upload([name("Générique intro"), file(wavOf(100))]);
    });

    it("CA-15: answers 200 with the jingle, its body and its content type ignored", async () => {
        const response = await server.inject({ method: "GET", url: `${SOUNDS_URL}/${FIRST_ID}`, headers: { ...as("admin"), "content-type": "application/json" }, payload: "{ not json" });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(resource(FIRST_ID, "Générique intro"));
    });

    it("CA-16: answers 404 NOT_FOUND to an id that no jingle has", async () => {
        const response = await call("GET", `${SOUNDS_URL}/${UNKNOWN_ID}`);

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual(NOT_FOUND);
    });

    it.each(["not-a-uuid", `${FIRST_ID}x`, ""])("CA-17: answers 400 INVALID_UUID to the id %j", async (id) => {
        const response = await call("GET", `${SOUNDS_URL}/${id}`);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(INVALID_UUID);
    });
});

describe("US-017/CA-18 to CA-21 - A jingle is deleted with its file on the assembled hub", () => {
    beforeEach(async () => {
        await startServer();
        await upload([name("Générique intro"), file(wavOf(100))]);
        await upload([name("Applaudissements"), file(wavOf(100))]);
        logger.info.mockClear();
    });

    it("CA-18: answers 204, removes the file and the jingle, keeps the other one, its body and its content type ignored", async () => {
        const response = await server.inject({ method: "DELETE", url: `${SOUNDS_URL}/${FIRST_ID}`, headers: { ...as("admin"), "content-type": "text/xml" }, payload: "<sound/>" });

        expect(response.statusCode).toBe(204);
        expect(response.body).toBe("");
        expect(filesOnDisk()).toEqual([`${SECOND_ID}.wav`]);
        expect((await call("GET", `${SOUNDS_URL}/${FIRST_ID}`)).statusCode).toBe(404);
        expect((await call("GET", SOUNDS_URL)).json()).toMatchObject({ data: [resource(SECOND_ID, "Applaudissements")], total: 1 });
        expect(logger.info).toHaveBeenCalledExactlyOnceWith({ event: "SOUND_DELETED", sound_id: FIRST_ID, name: "Générique intro", filename: `${FIRST_ID}.wav` });
    });

    it("CA-19: answers 404 NOT_FOUND to an id that no jingle has, and removes nothing", async () => {
        const response = await call("DELETE", `${SOUNDS_URL}/${UNKNOWN_ID}`);

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual(NOT_FOUND);
        expect(filesOnDisk()).toHaveLength(2);
    });

    it.each(["not-a-uuid", ""])("CA-20: answers 400 INVALID_UUID to the id %j, and removes nothing", async (id) => {
        const response = await call("DELETE", `${SOUNDS_URL}/${id}`);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(INVALID_UUID);
        expect(filesOnDisk()).toHaveLength(2);
    });

    it("CA-21: answers 204 and deletes the jingle when its file is already absent, and logs SOUND_DELETE_FILE_ERROR at WARN then SOUND_DELETED", async () => {
        rmSync(join(uploads, `${FIRST_ID}.wav`));

        const response = await call("DELETE", `${SOUNDS_URL}/${FIRST_ID}`);

        expect(response.statusCode).toBe(204);
        expect((await call("GET", `${SOUNDS_URL}/${FIRST_ID}`)).statusCode).toBe(404);
        expect(logger.warn).toHaveBeenCalledExactlyOnceWith({ event: "SOUND_DELETE_FILE_ERROR", sound_id: FIRST_ID, filename: `${FIRST_ID}.wav`, error: fileNotFound });
        expect(logger.info).toHaveBeenCalledExactlyOnceWith({ event: "SOUND_DELETED", sound_id: FIRST_ID, name: "Générique intro", filename: `${FIRST_ID}.wav` });
    });
});

describe("US-017/CA-31 and CA-32 - The token and the role are judged first on the assembled hub", () => {
    beforeEach(() => startServer());

    const requests = [
        ["POST", SOUNDS_URL], ["GET", SOUNDS_URL], ["GET", `${SOUNDS_URL}/${FIRST_ID}`], ["DELETE", `${SOUNDS_URL}/${FIRST_ID}`], ["GET", `${SOUNDS_URL}/not-a-uuid`]
    ] as const;
    const send = (method: "POST" | "GET" | "DELETE", url: string, token: string | null) =>
        method === "POST" ? upload([name("Générique intro"), file(wavOf(100))], token, url) : call(method, url, token);

    it.each(requests)("CA-31: answers 401 UNAUTHORIZED to a %s %s without token or with an invalid token, and writes nothing", async (method, url) => {
        for (const token of [null, "unknown"]) {
            const response = await send(method, url, token);
            expect(response.statusCode).toBe(401);
            expect(response.json()).toEqual(standardError(401, "UNAUTHORIZED", "Authentication token is missing or invalid."));
        }
        expect(filesOnDisk()).toEqual([]);
    });

    it.each(requests)("CA-32: answers 403 FORBIDDEN to a %s %s from a buzzer, and writes nothing", async (method, url) => {
        const response = await send(method, url, "player");

        expect(response.statusCode).toBe(403);
        expect(response.json()).toEqual(standardError(403, "FORBIDDEN", "You do not have permission to perform this action."));
        expect(filesOnDisk()).toEqual([]);
    });

    it("answers the 401 and the 403 to a JSON body before the 415", async () => {
        const post = (token: string | null) => server.inject({ method: "POST", url: SOUNDS_URL, headers: { ...as(token), "content-type": "application/json" }, payload: "{}" });

        expect((await post(null)).statusCode).toBe(401);
        expect((await post("player")).statusCode).toBe(403);
        expect((await post("admin")).statusCode).toBe(415);
    });
});

describe("US-017/CA-33 - The routes of the jingles count against the common rate limit on the assembled hub", () => {
    beforeEach(() => startServer(3));

    it("answers the fourth request of a minute with 429 RATE_LIMIT_EXCEEDED and Retry-After 60, uploads, readings and deletions counted together", async () => {
        const answered = [await upload([name("Générique intro"), file(wavOf(100))]), await call("GET", SOUNDS_URL), await call("DELETE", `${SOUNDS_URL}/${FIRST_ID}`), await call("GET", `${SOUNDS_URL}/${FIRST_ID}`)];

        expect(answered.map(response => response.statusCode)).toEqual([201, 200, 204, 429]);
        expect(answered[3]?.headers["retry-after"]).toBe("60");
        expect(answered[3]?.json()).toEqual(standardError(429, "RATE_LIMIT_EXCEEDED", "Too many requests. Please retry in 60 seconds."));
    });

    it("answers the 429 before the 401", async () => {
        const answered = [];
        for (let attempt = 0; attempt < 4; attempt++) answered.push(await call("GET", SOUNDS_URL, null));

        expect(answered.map(response => response.statusCode)).toEqual([401, 401, 401, 429]);
    });
});

describe("US-017/CA-34 - A method that the routes of the jingles do not support answers 405 with Allow on the assembled hub", () => {
    beforeEach(() => startServer());

    it.each([
        ["PUT", SOUNDS_URL, "GET, POST"], ["PATCH", SOUNDS_URL, "GET, POST"], ["DELETE", SOUNDS_URL, "GET, POST"],
        ["POST", `${SOUNDS_URL}/${FIRST_ID}`, "GET, DELETE"], ["PUT", `${SOUNDS_URL}/${FIRST_ID}`, "GET, DELETE"], ["PATCH", `${SOUNDS_URL}/${FIRST_ID}`, "GET, DELETE"],
        ["POST", `${SOUNDS_URL}/`, "GET, DELETE"]
    ])("answers 405 METHOD_NOT_ALLOWED with Allow to a %s %s", async (method, url, allow) => {
        const response = await server.inject({ method: method as "PUT", url, headers: as("admin") });

        expect(response.statusCode).toBe(405);
        expect(response.headers.allow).toBe(allow);
        expect(response.json()).toEqual(standardError(405, "METHOD_NOT_ALLOWED", `HTTP method ${method} is not allowed on this resource.`));
    });

    it("answers the 401 to an unsupported method without token, before the 405", async () => {
        const response = await server.inject({ method: "PUT", url: SOUNDS_URL });

        expect(response.statusCode).toBe(401);
    });
});

describe("US-017/CA-35 - A failure of the disk answers 500 without technical details on the assembled hub", () => {
    beforeEach(async () => {
        storage = { write: () => Promise.reject(new Error("EACCES: permission denied, open '/srv/uploads/sounds/x.wav'")), remove: () => Promise.resolve() };
        await startServer();
    });

    it("answers the standard 500 body to an upload whose file cannot be written, and stores no jingle", async () => {
        const response = await upload([name("Générique intro"), file(wavOf(100))]);

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(standardError(500, "INTERNAL_SERVER_ERROR", "An unexpected error occurred. Please try again later."));
        expect((await call("GET", SOUNDS_URL)).json()).toMatchObject({ data: [], total: 0 });
    });
});

describe("US-017/CA-35 - A failure of the database answers 500 without technical details on the assembled hub", () => {
    beforeEach(() => startServer());

    it.each([
        ["GET", SOUNDS_URL], ["GET", `${SOUNDS_URL}/${FIRST_ID}`], ["DELETE", `${SOUNDS_URL}/${FIRST_ID}`]
    ] as const)("answers the standard 500 body to a %s %s", async (method, url) => {
        database.exec("DROP TABLE T_SOUND_SND");

        const response = await call(method, url);

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(standardError(500, "INTERNAL_SERVER_ERROR", "An unexpected error occurred. Please try again later."));
    });
});
