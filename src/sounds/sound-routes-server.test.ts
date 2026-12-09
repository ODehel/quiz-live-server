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
