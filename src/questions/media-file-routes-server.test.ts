import Database from "better-sqlite3";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiskMediaStorage } from "../infrastructure/disk-media-storage";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { QuizServer } from "../quiz-server";
import { buildHub } from "../test-support/assembled-hub";
import { startOnFreePort } from "../test-support/hub-on-free-port";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "../websocket/connection-registry";

// US-016/CA-31 to CA-40 (decision #199) on the assembled hub: the real routes, the real middlewares and the real disk, the tokens of the admin and of a buzzer.
const QUESTION_ID = "019d6c17-1c08-7161-9358-fe4a116fa388";
const IMAGE_FILE = `${QUESTION_ID}-image.jpg`;
const AUDIO_FILE = `${QUESTION_ID}-audio.wav`;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 7, 7, 7, 7, 7]);
const WAV = Buffer.concat([Buffer.from("RIFF"), Buffer.from([4, 0, 0, 0]), Buffer.from("WAVE"), Buffer.from([9, 9, 9])]);

let database: Database.Database;
// The directory of the hub, which holds the directory of the uploads: a file beside the uploads is out of reach.
let root: string;
let uploads: string;
let server: QuizServer;

async function startHub(maxRequestsPerMinute?: number): Promise<void> {
    const clock = { now: () => new Date(Date.UTC(2026, 11, 9, 10, 0, 0)) };
    ({ server } = await startOnFreePort(port => buildHub({
        database, port, clock, registry: new ConnectionRegistry(clock), scheduler: { schedule: () => ({ cancel: () => { } }) }, uuids: { generate: vi.fn() },
        roles: { admin: UserRole.ADMIN, buzzer: UserRole.PLAYER }, participantResolver: { resolve: vi.fn() }, buzzerUsernames: { usernameOf: vi.fn() },
        mediaFileRoute: { uuidValidator: new UuidFormatValidator(), mediaFiles: new DiskMediaStorage(uploads) }, maxRequestsPerMinute
    })));
}

beforeEach(async () => {
    vi.spyOn(console, "log").mockImplementation(() => { });
    database = new Database(":memory:");
    root = mkdtempSync(join(tmpdir(), "quiz-media-files-"));
    uploads = join(root, "questions");
    await startHub();
});

afterEach(async () => {
    await server.stop();
    database.close();
    rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
});

// A null token is a request without token.
const fetchFile = (filename: string, token: string | null = "buzzer") =>
    server.inject({ method: "GET", url: `/uploads/questions/${filename}`, headers: token === null ? {} : { authorization: `Bearer ${token}` } });

describe("US-016/CA-31 to CA-33 - A buzzer or the admin reads the image or the sound of a question", () => {
    it.each([
        ["CA-31", "buzzer", IMAGE_FILE, JPEG, "image/jpeg"],
        ["CA-32", "buzzer", AUDIO_FILE, WAV, "audio/wav"],
        ["CA-33", "admin", IMAGE_FILE, JPEG, "image/jpeg"],
        ["CA-33", "admin", AUDIO_FILE, WAV, "audio/wav"]
    ])("%s: answers 200 to the %s with the bytes of %s as stored, its Content-Type and Content-Length its size", async (_ca, token, filename, content, contentType) => {
        writeFileSync(join(uploads, filename), content);

        const response = await fetchFile(filename, token);

        expect(response.statusCode).toBe(200);
        expect(response.headers["content-type"]).toBe(contentType);
        expect(response.rawPayload.equals(content)).toBe(true);
        expect(response.headers["content-length"]).toBe(String(content.length));
    });
});

describe("US-016/CA-34 - A client without a valid token is refused", () => {
    it.each([
        ["without token", null],
        ["with a token that is not valid", "unknown"]
    ])("CA-34: answers 401 UNAUTHORIZED %s, and reads no file", async (_case, token) => {
        writeFileSync(join(uploads, IMAGE_FILE), JPEG);
        const read = vi.spyOn(DiskMediaStorage.prototype, "read");

        const response = await fetchFile(IMAGE_FILE, token);

        expect(response.statusCode).toBe(401);
        expect(response.json()).toEqual({ status: 401, error: "UNAUTHORIZED", message: "Authentication token is missing or invalid." });
        expect(read).not.toHaveBeenCalled();
    });
});

const NOT_FOUND = { status: 404, error: "NOT_FOUND", message: "The requested resource was not found." };

// A buzzer asks for the name: the route answers its 404 and reads no file.
async function expectNotFoundAndUnread(filename: string): Promise<void> {
    const read = vi.spyOn(DiskMediaStorage.prototype, "read");

    const response = await fetchFile(filename);

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual(NOT_FOUND);
    expect(read).not.toHaveBeenCalled();
}

describe("US-016/CA-37 - A name out of the pattern <uuid>-(image|audio).(jpg|wav) is not found", () => {
    it.each([
        ["a file of the directory with another name", "kept.jpg"],
        ["another extension", `${QUESTION_ID}-image.png`],
        ["another type", `${QUESTION_ID}-video.jpg`],
        ["a type in capitals", `${QUESTION_ID}-IMAGE.jpg`],
        ["a name that is not a UUID", "not-a-uuid-image.jpg"],
        ["a UUID with a prefix", `x${QUESTION_ID}-image.jpg`],
        ["a suffix after the extension", `${QUESTION_ID}-image.jpg.bak`],
        ["no dash before the type", `${QUESTION_ID}image.jpg`]
    ])("answers 404 NOT_FOUND to %s, and reads no file, though the file is on the disk", async (_case, filename) => {
        writeFileSync(join(uploads, filename), JPEG);

        await expectNotFoundAndUnread(filename);
    });

    it.each(["..", "%2e%2e", `%2e%2e%2f${IMAGE_FILE}`, `..%2F${IMAGE_FILE}`, `%2E%2E%5C${IMAGE_FILE}`])("answers 404 NOT_FOUND to the name %s, and serves no file out of the directory of the uploads", async (filename) => {
        writeFileSync(join(root, IMAGE_FILE), JPEG);

        await expectNotFoundAndUnread(filename);
    });
});

describe("US-016/CA-38 - A name of the pattern without a file is not found", () => {
    it.each([
        ["never uploaded", IMAGE_FILE, []],
        ["of the type that the question has not, though it has the other", AUDIO_FILE, [IMAGE_FILE]],
        ["of the pattern whose type has no file of that extension", `${QUESTION_ID}-image.wav`, [IMAGE_FILE, AUDIO_FILE]]
    ])("answers 404 NOT_FOUND to a file %s", async (_case, filename, onDisk) => {
        onDisk.forEach(name => writeFileSync(join(uploads, name), JPEG));

        const response = await fetchFile(filename);

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual(NOT_FOUND);
    });
});

describe("US-016 (annex CA-InternalError) - A file that cannot be read", () => {
    it("answers the standard 500 body, without the cause, when the name is the one of a directory", async () => {
        mkdirSync(join(uploads, IMAGE_FILE));

        const response = await fetchFile(IMAGE_FILE);

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual({ status: 500, error: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred. Please try again later." });
    });
});

describe("US-016/CA-36 - The requests of the media files count in the common counter", () => {
    const RATE_LIMITED = { status: 429, error: "RATE_LIMIT_EXCEEDED", message: "Too many requests. Please retry in 60 seconds." };

    beforeEach(async () => {
        await server.stop();
        await startHub(3);
        writeFileSync(join(uploads, IMAGE_FILE), JPEG);
    });

    it("answers the fourth request of a minute with 429 RATE_LIMIT_EXCEEDED and Retry-After 60, before the 401 of a request without token", async () => {
        for (let attempt = 0; attempt < 3; attempt++) expect((await fetchFile(IMAGE_FILE)).statusCode).toBe(200);

        const response = await fetchFile(IMAGE_FILE, null);

        expect([response.statusCode, response.headers["retry-after"], response.json()]).toEqual([429, "60", RATE_LIMITED]);
    });

    it("counts the requests of the API with the ones of the media files", async () => {
        for (let attempt = 0; attempt < 3; attempt++) await server.inject({ method: "GET", url: "/api/v1/themes", headers: { authorization: "Bearer admin" } });

        const response = await fetchFile(IMAGE_FILE);

        expect(response.statusCode).toBe(429);
    });
});

describe("US-016/CA-37 - The URL that do not reach the route", () => {
    it.each(["/uploads/questions/", `/uploads/questions/${QUESTION_ID}/${IMAGE_FILE}`, "/uploads/questions"])("answers 404 NOT_FOUND without token to %s, which does not reach the route", async (url) => {
        const response = await server.inject({ method: "GET", url });

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual(NOT_FOUND);
    });
});

describe("US-016/CA-37 and CA-40 - The 401 comes before the 404 of a name, and the other methods are unknown", () => {
    it("CA-37: answers 401, not 404, to a name out of the pattern without token", async () => {
        const response = await fetchFile("kept.jpg", null);

        expect(response.statusCode).toBe(401);
    });

    it.each(["POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const)("CA-40: answers 404 NOT_FOUND, without Allow, to a %s of a file on the disk with a valid token", async (method) => {
        writeFileSync(join(uploads, IMAGE_FILE), JPEG);

        const response = await server.inject({ method, url: `/uploads/questions/${IMAGE_FILE}`, headers: { authorization: "Bearer admin" } });

        expect(response.statusCode).toBe(404);
        expect(response.headers.allow).toBeUndefined();
    });
});
