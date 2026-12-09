import Database from "better-sqlite3";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiskMediaStorage } from "../infrastructure/disk-media-storage";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { QuizServer } from "../quiz-server";
import { buildHub, freePort } from "../test-support/assembled-hub";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "../websocket/connection-registry";

// US-016/CA-31 to CA-40 (decision #199) on the assembled hub: the real routes, the real middlewares and the real disk, the tokens of the admin and of a buzzer.
const QUESTION_ID = "019d6c17-1c08-7161-9358-fe4a116fa388";
const IMAGE_FILE = `${QUESTION_ID}-image.jpg`;
const AUDIO_FILE = `${QUESTION_ID}-audio.wav`;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 7, 7, 7, 7, 7]);
const WAV = Buffer.concat([Buffer.from("RIFF"), Buffer.from([4, 0, 0, 0]), Buffer.from("WAVE"), Buffer.from([9, 9, 9])]);

let database: Database.Database;
let uploads: string;
let server: QuizServer;

async function startHub(): Promise<void> {
    const clock = { now: () => new Date(Date.UTC(2026, 11, 9, 10, 0, 0)) };
    server = buildHub({
        database, port: await freePort(), clock, registry: new ConnectionRegistry(clock), scheduler: { schedule: () => ({ cancel: () => { } }) }, uuids: { generate: vi.fn() },
        roles: { admin: UserRole.ADMIN, buzzer: UserRole.PLAYER }, participantResolver: { resolve: vi.fn() }, buzzerUsernames: { usernameOf: vi.fn() },
        questionRoute: { uuidValidator: new UuidFormatValidator(), mediaFiles: new DiskMediaStorage(uploads) }
    });
    await server.start();
}

beforeEach(async () => {
    vi.spyOn(console, "log").mockImplementation(() => { });
    database = new Database(":memory:");
    uploads = mkdtempSync(join(tmpdir(), "quiz-media-files-"));
    await startHub();
});

afterEach(async () => {
    await server.stop();
    database.close();
    rmSync(uploads, { recursive: true, force: true });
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

describe("US-016/CA-34 and CA-35 - A client without a valid token is refused", () => {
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
