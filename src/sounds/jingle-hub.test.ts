import Database from "better-sqlite3";
import { join } from "node:path";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuizServer } from "../quiz-server";
import { DiskMediaStorage } from "../infrastructure/disk-media-storage";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { buildHub, connectClient, freePort, HubClient, stopHub } from "../test-support/assembled-hub";
import { uploadTo, wavOf } from "../test-support/upload-hub";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "../websocket/connection-registry";
import { DefaultSoundService } from "./default-sound-service";
import { SqliteSoundRepository } from "./sqlite-sound-repository";

// US-017/CA-22, CA-25, CA-37 and CA-38 on the assembled hub: the jingle uploaded by the admin, played over a real WebSocket, then fetched by the buzzer at the URL it
// was sent, from the real database and the real disk. The hub of the tests has no base: the URL sent is the path of the file.
const SOUND_ID = "019d9a00-0000-7000-8000-000000000001";
const ROLES: Record<string, UserRole> = { admin: UserRole.ADMIN, quiz_buzzer_01: UserRole.PLAYER };

let database: Database.Database;
let uploads: string;
let server: QuizServer;
let clients: HubClient[];

beforeEach(async () => {
    vi.spyOn(console, "log").mockImplementation(() => { });
    database = new Database(":memory:");
    uploads = mkdtempSync(join(tmpdir(), "quiz-jingles-hub-"));
    clients = [];
    const clock = { now: () => new Date(Date.UTC(2026, 11, 9, 10, 0, 0)) };
    const storage = new DiskMediaStorage(uploads);
    const port = await freePort();
    server = buildHub({
        database, port, clock, registry: new ConnectionRegistry(clock), scheduler: { schedule: () => ({ cancel: () => { } }) }, uuids: { generate: () => SOUND_ID }, roles: ROLES,
        buzzerUsernames: { usernameOf: sub => Promise.resolve(sub) }, participantResolver: { resolve: (sub: string) => Promise.resolve({ id: sub, username: sub, role: ROLES[sub] ?? UserRole.PLAYER }) },
        soundRoute: {
            uuidValidator: new UuidFormatValidator(), soundFiles: storage,
            soundService: new DefaultSoundService(clock, { generate: () => SOUND_ID }, new SqliteSoundRepository(database), storage, { uploaded: vi.fn(), deleted: vi.fn(), deleteFileError: vi.fn() })
        }
    });
    await server.start();
    await connectClient(port, clients, "admin");
    await connectClient(port, clients, "quiz_buzzer_01");
});

afterEach(async () => {
    await stopHub(clients, server, database);
    rmSync(uploads, { recursive: true, force: true });
    vi.restoreAllMocks();
});

const [admin, buzzer] = [() => clients[0] as HubClient, () => clients[1] as HubClient];

// The admin plays the jingle on every buzzer; resolves on the first message of the type given that the client receives after it.
async function playThenReceive(client: () => HubClient, type: string): Promise<Record<string, unknown>> {
    const before = client().inbox.length;
    admin().socket.send(JSON.stringify({ type: "play_sound", sound_id: SOUND_ID }));
    return await vi.waitFor(() => {
        const message = client().inbox.slice(before).find(received => received.type === type);
        expect(message).toBeDefined();
        return message as Record<string, unknown>;
    });
}

const fetchAsBuzzer = (url: string) => server.inject({ method: "GET", url, headers: { authorization: "Bearer quiz_buzzer_01" } });

describe("US-017/CA-22, CA-37 and CA-38 - A jingle uploaded is played on the buzzer, which fetches its file at the URL it is sent", () => {
    it("sends the buzzer the URL of the file uploaded, which serves the bytes of the upload", async () => {
        const content = wavOf(512, 3);
        await uploadTo(server, "/api/v1/sounds", [{ name: "name", value: "Générique" }, { name: "file", value: content, filename: "g.wav", contentType: "audio/wav" }], "admin");

        const played = await playThenReceive(buzzer, "play_sound_url");
        const response = await fetchAsBuzzer(played.url as string);

        expect(played).toEqual({ type: "play_sound_url", sound_id: SOUND_ID, url: `/uploads/sounds/${SOUND_ID}.wav` });
        expect([response.statusCode, response.headers["content-type"], response.rawPayload.equals(content)]).toEqual([200, "audio/wav", true]);
    });
});

describe("US-017/CA-25 and CA-40 - A jingle is judged in the database only", () => {
    it("plays a jingle whose file is missing on the disk, and the buzzer is answered 404 at the URL it is sent", async () => {
        new SqliteSoundRepository(database).insert({ id: SOUND_ID, name: "Perdu", filename: `${SOUND_ID}.wav`, created_at: "2026-12-09T10:00:00.000Z" });

        const played = await playThenReceive(buzzer, "play_sound_url");

        expect((await fetchAsBuzzer(played.url as string)).statusCode).toBe(404);
    });

    it("refuses with SOUND_NOT_FOUND a jingle that is not in the database, though its file is on the disk", async () => {
        writeFileSync(join(uploads, `${SOUND_ID}.wav`), wavOf(100));

        const refusal = await playThenReceive(admin, "error");

        expect(refusal).toEqual({ type: "error", code: "SOUND_NOT_FOUND", message: "The requested sound was not found." });
        expect(buzzer().inbox.map(message => message.type)).not.toContain("play_sound_url");
    });
});
