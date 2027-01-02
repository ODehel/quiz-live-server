import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { callsWaitingForEachOther } from "../test-support/calls-waiting-for-each-other";
import { IGNORED_REQUEST_BODIES } from "../test-support/ignored-request-bodies";
import { MultipartPart } from "../test-support/multipart-payload";
import { as, expectForbidden, expectMethodNotAllowed, expectTokenAndRoleBefore415, expectUnauthorized, filesIn, INTERNAL_ERROR, RATE_LIMITED, standardError, UNSUPPORTED_MEDIA_TYPE, uploadInCapitalsTo, uploadTo, useUploadFixture, wavOf } from "../test-support/upload-hub";
import { DefaultSoundService } from "./default-sound-service";
import { PinoSoundReporter } from "./pino-sound-reporter";
import { SqliteSoundRepository } from "./sqlite-sound-repository";

// The routes of the jingles on the whole hub (real service, real repository on an in-memory database, real disk), asked as an administrator would.
const SOUNDS_URL = "/api/v1/sounds";
const FIRST_ID = "019d9a00-0000-7000-8000-000000000001";
const NOW = new Date(Date.UTC(2026, 11, 9, 10, 0, 0));
const file = (content: Buffer, contentType = "audio/wav", filename = "jingle.mp3"): MultipartPart => ({ name: "file", value: content, filename, contentType });
const name = (value: string): MultipartPart => ({ name: "name", value });

const hub = useUploadFixture();

function startServer(maxRequestsPerMinute?: number): Promise<void> {
    const clock = { now: () => NOW };
    const ids = [FIRST_ID, "019d9a00-0000-7000-8000-000000000002", "019d9a00-0000-7000-8000-000000000003", "019d9a00-0000-7000-8000-000000000004"];
    const reporter = new PinoSoundReporter(hub.logger);
    return hub.start(clock, {
        maxRequestsPerMinute,
        soundRoute: { uuidValidator: new UuidFormatValidator(), soundService: new DefaultSoundService(clock, { generate: () => ids.shift() ?? "" }, new SqliteSoundRepository(hub.database), hub.storage, reporter) }
    });
}

const upload = (parts: MultipartPart[], token: string | null = "admin", url = SOUNDS_URL) => uploadTo(hub.server, url, parts, token);
const filesOnDisk = () => filesIn(hub.uploads);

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
        expect(readFileSync(join(hub.uploads, `${FIRST_ID}.wav`)).equals(content)).toBe(true);
    });

    it("logs SOUND_UPLOADED with the jingle, its name, its file and its size", async () => {
        await upload([name("Générique intro"), file(wavOf(2048))]);

        expect(hub.logger.info).toHaveBeenCalledExactlyOnceWith({ event: "SOUND_UPLOADED", sound_id: FIRST_ID, name: "Générique intro", filename: `${FIRST_ID}.wav`, size_bytes: 2048 });
    });
});

const TEN_MEBIBYTES = 10 * 1024 * 1024;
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
        ["a JPEG announced as audio/wav", file(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]), "audio/wav")],
        ["a RIFF whose form type is AVI announced as audio/wav", file(Buffer.concat([Buffer.from("RIFF"), Buffer.from([4, 0, 0, 0]), Buffer.from("AVI "), Buffer.alloc(20, 1)]), "audio/wav")]
    ])("CA-7: answers 400 INVALID_MEDIA_TYPE to %s, and writes nothing", async (_name, part) => {
        const response = await upload([name("Générique intro"), part]);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(standardError(400, "INVALID_MEDIA_TYPE", "File MIME type is not allowed for the declared media type."));
        expect(filesOnDisk()).toEqual([]);
    });

    it("CA-7: accepts a WAV announced as AUDIO/WAV, the multipart parser lowering the announced type before the hub compares it", async () => {
        const response = await uploadInCapitalsTo(hub.server, SOUNDS_URL, [name("Générique intro"), file(wavOf(100))], "audio/wav");

        expect(response.statusCode).toBe(201);
        expect(filesOnDisk()).toEqual([`${FIRST_ID}.wav`]);
    });

    it("CA-8: accepts a file of exactly 10 MiB, stored whole", async () => {
        const response = await upload([name("Générique intro"), file(wavOf(TEN_MEBIBYTES))]);

        expect(response.statusCode).toBe(201);
        expect(readFileSync(join(hub.uploads, `${FIRST_ID}.wav`)).length).toBe(TEN_MEBIBYTES);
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

describe("US-017/CA-9 - Two uploads of a name at the same time on the assembled hub", () => {
    beforeEach(async () => {
        // The real disk, whose two writes wait for each other: both uploads pass the check of the name before either is inserted.
        const disk = hub.storage;
        const bothWrites = callsWaitingForEachOther(2);
        hub.storage = {
            write: (filename, content) => bothWrites().then(() => disk.write(filename, content)),
            remove: filename => disk.remove(filename)
        };
        await startServer();
    });

    // The real disk decides which write ends first, hence which upload wins: the test asserts the winner and the loser, not which is which (#205).
    it("answers 201 to one and 409 SOUND_ALREADY_EXISTS to the other, whose file is removed, the winner stored alone", async () => {
        const [first, second] = await Promise.all([upload([name("Générique intro"), file(wavOf(100))]), upload([name("générique INTRO"), file(wavOf(100))])]);
        const [winner, loser] = first.statusCode <= second.statusCode ? [first, second] : [second, first];

        expect(winner.statusCode).toBe(201);
        expect(loser.statusCode).toBe(409);
        expect(loser.json()).toEqual(standardError(409, "SOUND_ALREADY_EXISTS", "A sound with this name already exists."));
        const { id, name: winnerName } = winner.json<{ id: string; name: string }>();
        expect(filesOnDisk()).toEqual([`${id}.wav`]);
        expect((await call("GET", SOUNDS_URL)).json()).toMatchObject({ data: [{ id, name: winnerName }], total: 1 });
    });
});

describe("US-017/CA-10 - A body that is not multipart/form-data with a boundary on the assembled hub", () => {
    beforeEach(() => startServer());

    it.each([
        ["application/json", JSON.stringify({ name: "Générique intro" })],
        ["text/plain", "Générique intro"],
        ["application/x-www-form-urlencoded", "name=G%C3%A9n%C3%A9rique"],
        ["multipart/mixed; boundary=abc", "--abc--"],
        ["multipart/form-data", "--abc--"]
    ])("answers the native 415 FST_ERR_CTP_INVALID_MEDIA_TYPE to %s", async (contentType, payload) => {
        const response = await hub.server.inject({ method: "POST", url: SOUNDS_URL, headers: { ...as("admin"), "content-type": contentType }, payload });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(UNSUPPORTED_MEDIA_TYPE);
    });

    it("answers the native 415 to a request without content type", async () => {
        const response = await hub.server.inject({ method: "POST", url: SOUNDS_URL, headers: as("admin") });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(UNSUPPORTED_MEDIA_TYPE);
    });
});

const SECOND_ID = "019d9a00-0000-7000-8000-000000000002";
const UNKNOWN_ID = "018e4f5a-0000-0000-0000-000000000000";
const resource = (id: string, soundName: string) => ({ id, name: soundName, filename: `${id}.wav`, url: `/uploads/sounds/${id}.wav`, created_at: NOW.toISOString() });
const NOT_FOUND = standardError(404, "NOT_FOUND", "The requested sound was not found.");
const fileNotFound: unknown = expect.stringContaining("ENOENT");
const INVALID_UUID = standardError(400, "INVALID_UUID", "The provided ID is not a valid UUID.");
const call = (method: "GET" | "DELETE", url: string, token: string | null = "admin") => hub.server.inject({ method, url, headers: as(token) });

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

    it("CA-12: answers 200 with no jingle to the greatest page, the largest safe integer", async () => {
        const response = await call("GET", `${SOUNDS_URL}?page=9007199254740991`);

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ data: [], page: 9007199254740991, limit: 20, total: 0, total_pages: 0 });
    });

    it.each(["page=0", "page=-1", "page=A", "page=9007199254740992", "limit=0", "limit=101", "limit=abc"])("CA-13: answers 400 INVALID_PAGINATION to ?%s", async (query) => {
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
        const response = await hub.server.inject({ method: "GET", url: `${SOUNDS_URL}/${FIRST_ID}`, headers: { ...as("admin"), "content-type": "application/json" }, payload: "{ not json" });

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
        hub.logger.info.mockClear();
    });

    it("CA-18: answers 204, removes the file and the jingle, keeps the other one, its body and its content type ignored", async () => {
        const response = await hub.server.inject({ method: "DELETE", url: `${SOUNDS_URL}/${FIRST_ID}`, headers: { ...as("admin"), "content-type": "text/xml" }, payload: "<sound/>" });

        expect(response.statusCode).toBe(204);
        expect(response.body).toBe("");
        expect(filesOnDisk()).toEqual([`${SECOND_ID}.wav`]);
        expect((await call("GET", `${SOUNDS_URL}/${FIRST_ID}`)).statusCode).toBe(404);
        expect((await call("GET", SOUNDS_URL)).json()).toMatchObject({ data: [resource(SECOND_ID, "Applaudissements")], total: 1 });
        expect(hub.logger.info).toHaveBeenCalledExactlyOnceWith({ event: "SOUND_DELETED", sound_id: FIRST_ID, name: "Générique intro", filename: `${FIRST_ID}.wav` });
    });

    it.each(IGNORED_REQUEST_BODIES)("CA-18: answers 204 with %s, and removes the jingle", async (_label, init) => {
        const response = await hub.server.inject({ method: "DELETE", url: `${SOUNDS_URL}/${FIRST_ID}`, ...init, headers: { ...as("admin"), ...init.headers } });

        expect(response.statusCode).toBe(204);
        expect(filesOnDisk()).toEqual([`${SECOND_ID}.wav`]);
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
        rmSync(join(hub.uploads, `${FIRST_ID}.wav`));

        const response = await call("DELETE", `${SOUNDS_URL}/${FIRST_ID}`);

        expect(response.statusCode).toBe(204);
        expect((await call("GET", `${SOUNDS_URL}/${FIRST_ID}`)).statusCode).toBe(404);
        expect(hub.logger.warn).toHaveBeenCalledExactlyOnceWith({ event: "SOUND_DELETE_FILE_ERROR", sound_id: FIRST_ID, filename: `${FIRST_ID}.wav`, error: fileNotFound });
        expect(hub.logger.info).toHaveBeenCalledExactlyOnceWith({ event: "SOUND_DELETED", sound_id: FIRST_ID, name: "Générique intro", filename: `${FIRST_ID}.wav` });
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
        await expectUnauthorized(token => send(method, url, token));
        expect(filesOnDisk()).toEqual([]);
    });

    it.each(requests)("CA-32: answers 403 FORBIDDEN to a %s %s from a buzzer, and writes nothing", async (method, url) => {
        expectForbidden(await send(method, url, "player"));
        expect(filesOnDisk()).toEqual([]);
    });

    it("answers the 401 and the 403 to a JSON body before the 415", async () => {
        await expectTokenAndRoleBefore415(hub.server, SOUNDS_URL);
    });
});

describe("US-017/CA-33 - The routes of the jingles count against the common rate limit on the assembled hub", () => {
    beforeEach(() => startServer(3));

    it("answers the fourth request of a minute with 429 RATE_LIMIT_EXCEEDED and Retry-After 60, uploads, readings and deletions counted together", async () => {
        const answered = [await upload([name("Générique intro"), file(wavOf(100))]), await call("GET", SOUNDS_URL), await call("DELETE", `${SOUNDS_URL}/${FIRST_ID}`), await call("GET", `${SOUNDS_URL}/${FIRST_ID}`)];

        expect(answered.map(response => response.statusCode)).toEqual([201, 200, 204, 429]);
        expect(answered[3]?.headers["retry-after"]).toBe("60");
        expect(answered[3]?.json()).toEqual(RATE_LIMITED);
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
    ])("answers 401 without token, then 405 METHOD_NOT_ALLOWED with Allow, to a %s %s", async (method, url, allow) => {
        await expectMethodNotAllowed(hub.server, method, url, allow);
    });
});

describe("US-017/CA-35 - A failure of the disk answers 500 without technical details on the assembled hub", () => {
    beforeEach(async () => {
        hub.storage = { write: () => Promise.reject(new Error("EACCES: permission denied, open '/srv/uploads/sounds/x.wav'")), remove: () => Promise.resolve() };
        await startServer();
    });

    it("answers the standard 500 body to an upload whose file cannot be written, and stores no jingle", async () => {
        const response = await upload([name("Générique intro"), file(wavOf(100))]);

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(INTERNAL_ERROR);
        expect((await call("GET", SOUNDS_URL)).json()).toMatchObject({ data: [], total: 0 });
    });
});

describe("US-017/CA-35 - A failure of the database answers 500 without technical details on the assembled hub", () => {
    beforeEach(() => startServer());

    it.each([
        ["GET", SOUNDS_URL], ["GET", `${SOUNDS_URL}/${FIRST_ID}`], ["DELETE", `${SOUNDS_URL}/${FIRST_ID}`]
    ] as const)("answers the standard 500 body to a %s %s", async (method, url) => {
        hub.database.exec("DROP TABLE T_SOUND_SND");

        const response = await call(method, url);

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(INTERNAL_ERROR);
    });

    it("answers the standard 500 body to an upload whose insertion the database refuses after the file is written, and removes the file", async () => {
        hub.database.exec("CREATE TRIGGER T_SOUND_SND_REFUSED BEFORE INSERT ON T_SOUND_SND BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END");

        const response = await upload([name("Générique intro"), file(wavOf(100))]);

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(INTERNAL_ERROR);
        expect(filesOnDisk()).toEqual([]);
        expect(hub.logger.info).not.toHaveBeenCalled();
        expect(hub.logger.warn).not.toHaveBeenCalled();
    });
});
