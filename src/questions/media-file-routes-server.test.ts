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
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 7, 7, 7, 7, 7]);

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

describe("US-016/CA-31 - A buzzer reads the image of a question", () => {
    it("answers 200 with the bytes of the file as stored, Content-Type image/jpeg and Content-Length its size", async () => {
        writeFileSync(join(uploads, IMAGE_FILE), JPEG);

        const response = await fetchFile(IMAGE_FILE);

        expect(response.statusCode).toBe(200);
        expect(response.rawPayload.equals(JPEG)).toBe(true);
        expect(response.headers["content-type"]).toBe("image/jpeg");
        expect(response.headers["content-length"]).toBe(String(JPEG.length));
    });
});
