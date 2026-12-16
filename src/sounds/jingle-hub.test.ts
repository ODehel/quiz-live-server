import Database from "better-sqlite3";
import { join } from "node:path";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuizServer } from "../quiz-server";
import { DiskMediaStorage } from "../infrastructure/disk-media-storage";
import { SqliteQuestionRepository } from "../questions/sqlite-question-repository";
import { SqliteQuizRepository } from "../quizzes/sqlite-quiz-repository";
import { SqliteThemeRepository } from "../themes/sqlite-theme-repository";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { buildHub, connectClient, HubClient, stopHub } from "../test-support/assembled-hub";
import { startOnFreePort } from "../test-support/hub-on-free-port";
import { uploadTo, wavOf } from "../test-support/upload-hub";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "../websocket/connection-registry";
import { DefaultSoundService } from "./default-sound-service";
import { SqliteSoundRepository } from "./sqlite-sound-repository";
import { quizIdOf } from "../quizzes/quiz-id";
import { questionIdOf } from "../questions/question-id";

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
    let port: number;
    ({ server, port } = await startOnFreePort(free => buildHub({
        database, port: free, clock, registry: new ConnectionRegistry(clock), scheduler: { schedule: () => ({ cancel: () => { } }) }, uuids: { generate: () => SOUND_ID }, roles: ROLES,
        buzzerUsernames: { usernameOf: sub => Promise.resolve(sub) }, participantResolver: { resolve: (sub: string) => Promise.resolve({ id: sub, username: sub, role: ROLES[sub] ?? UserRole.PLAYER }) },
        soundRoute: {
            uuidValidator: new UuidFormatValidator(), soundFiles: storage,
            soundService: new DefaultSoundService(clock, { generate: () => SOUND_ID }, new SqliteSoundRepository(database), storage, { uploaded: vi.fn(), deleted: vi.fn(), deleteFileError: vi.fn() })
        }
    })));
    await connectClient(port, clients, "admin");
    await connectClient(port, clients, "quiz_buzzer_01");
});

afterEach(async () => {
    await stopHub(clients, server, database);
    rmSync(uploads, { recursive: true, force: true });
    vi.restoreAllMocks();
});

const [admin, buzzer] = [() => clients[0] as HubClient, () => clients[1] as HubClient];

// The admin sends the message; resolves on the first message of the type given that the client receives after it.
async function sendThenReceive(client: () => HubClient, message: object, type: string): Promise<Record<string, unknown>> {
    const before = client().inbox.length;
    admin().socket.send(JSON.stringify(message));
    return await vi.waitFor(() => {
        const received = client().inbox.slice(before).find(candidate => candidate.type === type);
        expect(received).toBeDefined();
        return received as Record<string, unknown>;
    });
}

// The admin plays the jingle on every buzzer, or on the buzzers that the targets name.
const playThenReceive = (client: () => HubClient, type: string, targets?: string[]) => sendThenReceive(client, { type: "play_sound", sound_id: SOUND_ID, targets }, type);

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

const QUIZ_ID = quizIdOf("019d9a00-0000-7000-8000-000000000a01");
const QUESTION_ID = questionIdOf("019d9a00-0000-7000-8000-000000000a10");

// A quiz of one MCQ question, whose game is created for Alice, on the buzzer connected, then started: its question is open once its choices are revealed.
async function openQuestionOfAGame(): Promise<void> {
    const at = "2026-12-09T08:00:00.000Z";
    new SqliteThemeRepository(database).insert({ id: "019d9a00-0000-7000-8000-0000000000a1", name: "Géographie", created_at: at, last_updated_at: null });
    new SqliteQuestionRepository(database).insert({
        id: QUESTION_ID, type: "MCQ", theme_id: "019d9a00-0000-7000-8000-0000000000a1", title: "Capitale ?", choices: ["Paris", "Lyon", "Marseille", "Toulouse"], correct_answer: "Paris",
        level: 1, time_limit: 30, points: 10, image_path: null, audio_path: null, created_at: at, last_updated_at: null
    });
    new SqliteQuizRepository(database).insert({ id: QUIZ_ID, name: "Quiz", question_ids: [QUESTION_ID], created_at: at, last_updated_at: null });
    const headers = { authorization: "Bearer admin", "content-type": "application/json" };
    const created = await server.inject({ method: "POST", url: "/api/v1/games", headers, payload: JSON.stringify({ quiz_id: QUIZ_ID, participants: ["Alice"] }) });
    const started = await server.inject({ method: "POST", url: `/api/v1/games/${created.json<{ id: string }>().id}/start`, headers: { authorization: "Bearer admin" } });
    expect(started.statusCode).toBe(200);
    await sendThenReceive(admin, { type: "trigger_title" }, "question_title");
    await sendThenReceive(admin, { type: "trigger_choices" }, "question_choices");
}

describe("US-017 - play_sound is accepted in every state, with a game in progress as without", () => {
    it("plays the jingle on the buzzer targeted while the question of the game is open", async () => {
        new SqliteSoundRepository(database).insert({ id: SOUND_ID, name: "Générique", filename: `${SOUND_ID}.wav`, created_at: "2026-12-09T10:00:00.000Z" });
        await openQuestionOfAGame();

        const played = await playThenReceive(buzzer, "play_sound_url", ["quiz_buzzer_01"]);

        expect(played).toEqual({ type: "play_sound_url", sound_id: SOUND_ID, url: `/uploads/sounds/${SOUND_ID}.wav` });
    });
});
