import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { SqliteQuestionRepository } from "../questions/sqlite-question-repository";
import { QuizServer } from "../quiz-server";
import { SqliteQuizRepository } from "../quizzes/sqlite-quiz-repository";
import { SqliteSoundRepository } from "../sounds/sqlite-sound-repository";
import { authenticateWith, buildHub, HubClient, HubMessage, stopHub } from "../test-support/assembled-hub";
import { DrivenScheduler } from "../test-support/driven-scheduler";
import { startOnFreePort } from "../test-support/hub-on-free-port";
import { SqliteThemeRepository } from "../themes/sqlite-theme-repository";
import { toRoleLabel } from "../users/role-label";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "./connection-registry";
import { quizIdOf } from "../quizzes/quiz-id";
import { questionIdOf } from "../questions/question-id";

// The reference messages of the WebSocket protocol, which the Angular admin and the firmware of the buzzers check their own messages against (docs/protocol/README.md).
// The messages of the clients are read from the file and sent to the assembled hub by a scripted game, which proves the hub accepts them; the messages of the hub are
// the frames that the admin and the buzzers really receive, one example of each shape, and must be the ones of the file: a difference fails, and
// `npx vitest run src/websocket/protocol-messages.test.ts --update` writes the file again. Every value is fixed: the clock, the timers, the identifiers and the tokens.
const ROOT = resolve(__dirname, "../..");
const REFERENCES_FILE = join(ROOT, "docs/protocol/messages.json");

type Role = "admin" | "buzzer";
type Example = Record<string, unknown>;

interface Reference {
    type: string;
    from: "hub" | Role;
    to: "hub" | Role;
    example: Example;
}

interface References {
    messages: Reference[];
}

// A client of the scripted game: its role and its connection.
interface Party {
    role: Role;
    client: HubClient;
}

const T0 = Date.UTC(2026, 11, 15, 10, 0, 0);
// The tokens that the hub of the test accepts: each is the subject of its user. Every token expires an hour after it is sent, by the clock of the hub.
const USERS: Record<string, { username: string, role: UserRole }> = {
    "admin-token": { username: "quiz_admin", role: UserRole.ADMIN },
    "buzzer-01-token": { username: "quiz_buzzer_01", role: UserRole.PLAYER },
    "buzzer-02-token": { username: "quiz_buzzer_02", role: UserRole.PLAYER },
    "buzzer-03-token": { username: "quiz_buzzer_03", role: UserRole.PLAYER }
};
const TOKEN_LIFETIME_MS = 3_600_000;
const EXPIRED_TOKEN = "expired-token";
const MEDIA_BASE_URL = "https://192.168.1.10:3000";
const THEME_ID = "019d9a00-0000-7000-8000-0000000000e1";
const QUIZ_ID = quizIdOf("019d9a00-0000-7000-8000-0000000000f1");
const EMPTY_QUIZ_ID = quizIdOf("019d9a00-0000-7000-8000-0000000000f2");
const MCQ_ID = questionIdOf("019d9a00-0000-7000-8000-0000000000b1");
const SPEED_ID = questionIdOf("019d9a00-0000-7000-8000-0000000000b2");
// The jingle that the play_sound of the file names.
const SOUND_ID = "019d9a00-0000-7000-8000-00000000a001";
const MCQ_TIME_LIMIT_MS = 20_000;

let database: Database.Database;
let server: QuizServer;
let port: number;
let clients: HubClient[];
let parties: Party[];
let scheduler: DrivenScheduler;
let nowMs: number;
let references: References;
let sent: Set<Reference>;

const readReferences = (): References => JSON.parse(readFileSync(REFERENCES_FILE, "utf8")) as References;

function insertQuizzes(): void {
    const created_at = "2026-12-01T08:00:00.000Z";
    new SqliteThemeRepository(database).insert({ id: THEME_ID, name: "Géographie", created_at, last_updated_at: null });
    const questions = new SqliteQuestionRepository(database);
    questions.insert({
        id: MCQ_ID, type: "MCQ", theme_id: THEME_ID, title: "Quelle est la capitale de la France ?", choices: ["Paris", "Lyon", "Marseille", "Toulouse"], correct_answer: "Paris",
        level: 1, time_limit: MCQ_TIME_LIMIT_MS / 1000, points: 10, image_path: `/uploads/questions/${MCQ_ID}-image.jpg`, audio_path: null, created_at, last_updated_at: null
    });
    questions.insert({
        id: SPEED_ID, type: "SPEED", theme_id: THEME_ID, title: "Quel est le plus grand océan du monde ?", correct_answer: "Pacifique",
        level: 2, time_limit: 15, points: 20, image_path: null, audio_path: null, created_at, last_updated_at: null
    });
    const quizzes = new SqliteQuizRepository(database);
    quizzes.insert({ id: QUIZ_ID, name: "Culture générale", question_ids: [MCQ_ID, SPEED_ID], created_at, last_updated_at: null });
    quizzes.insert({ id: EMPTY_QUIZ_ID, name: "Quiz sans question", question_ids: [], created_at, last_updated_at: null });
    new SqliteSoundRepository(database).insert({ id: SOUND_ID, name: "Générique", filename: `${SOUND_ID}.wav`, created_at });
}

// Expired, unknown or valid, as the validator of the real hub tells.
function inspectToken(token: string): { valid: boolean, reason: string } {
    if (token === EXPIRED_TOKEN) {
        return { valid: false, reason: "expired" };
    }
    return token in USERS ? { valid: true, reason: "valid" } : { valid: false, reason: "invalid" };
}

function buildServer(free: number): QuizServer {
    const clock = { now: () => new Date(nowMs) };
    let generated = 0;
    return buildHub({
        database, port: free, clock, registry: new ConnectionRegistry(clock), scheduler,
        uuids: { generate: () => `019d9a00-0000-7000-8000-${String(++generated).padStart(12, "0")}` },
        roles: Object.fromEntries(Object.entries(USERS).map(([token, user]) => [token, user.role])),
        participantResolver: { resolve: sub => Promise.resolve(sub in USERS ? { id: sub, ...USERS[sub] as { username: string, role: UserRole } } : null) },
        buzzerUsernames: { usernameOf: sub => Promise.resolve(USERS[sub]?.username ?? sub) },
        mediaBaseUrl: MEDIA_BASE_URL, inspectToken
    });
}

beforeEach(async () => {
    vi.spyOn(console, "log").mockImplementation(() => { });
    database = new Database(":memory:");
    insertQuizzes();
    clients = [];
    parties = [];
    scheduler = new DrivenScheduler();
    nowMs = T0;
    references = readReferences();
    sent = new Set();
    ({ server, port } = await startOnFreePort(buildServer));
});

afterEach(async () => {
    await stopHub(clients, server, database);
    vi.restoreAllMocks();
});

// The example of the file that the client of that role sends: the scripted game sends it as it is, which proves the hub accepts it.
function example(from: Role, type: string): Example {
    const reference = references.messages.find(message => message.from === from && message.type === type);
    if (reference === undefined) {
        throw new Error(`docs/protocol/messages.json has no ${type} from the ${from}`);
    }
    sent.add(reference);
    return reference.example;
}

// Resolves once the client has received a message of that type after the mark (a number of messages).
async function arrival(client: HubClient, type: string, mark: number): Promise<void> {
    while (!client.inbox.slice(mark).some(message => message.type === type)) {
        await new Promise(resolveOnMessage => client.socket.once("message", resolveOnMessage));
    }
}

function closed(socket: WebSocket): Promise<void> {
    return socket.readyState === WebSocket.CLOSED ? Promise.resolve() : new Promise(resolveOnClose => socket.once("close", () => resolveOnClose()));
}

const admin = (): Party => parties[0] as Party;

// The client asks for the state of the game; resolves once it has received it.
const askState = (party: Party): Promise<void> => exchange(party, example(party.role, "request_game_state"), [[party, "game_state_sync"]]);

// The client sends the message; resolves once each party named has received a message of the type named with it.
async function exchange(sender: Party, message: object, expected: Array<[Party, string]>): Promise<void> {
    const marks = expected.map(([party]) => party.client.inbox.length);
    sender.client.socket.send(JSON.stringify(message));
    await Promise.all(expected.map(([party, type], index) => arrival(party.client, type, marks[index] as number)));
}

// The client sends the auth of the file, with another token when one is given; resolves once it is authenticated (auth_success) and, for a buzzer,
// once the admin is told (US-009 CA-27).
async function connect(role: Role, token?: string, news?: string): Promise<Party> {
    const mark = parties.length === 0 ? 0 : admin().client.inbox.length;
    const auth = token === undefined ? example(role, "auth") : { ...example(role, "auth"), token };
    const party = { role, client: await authenticateWith(port, clients, auth) };
    parties.push(party);
    if (role === "buzzer") {
        await arrival(admin().client, "buzzer_connected", mark);
    }
    if (news !== undefined) {
        await arrival(party.client, news, 0);
    }
    return party;
}

// The connection ends, closed by the client, or by the hub on what the action does; resolves once the admin is told the buzzer left.
async function leave(party: Party, action: () => void = () => party.client.socket.close()): Promise<void> {
    const mark = admin().client.inbox.length;
    const ended = closed(party.client.socket);
    action();
    await ended;
    await arrival(admin().client, "buzzer_disconnected", mark);
}

// The buzzer leaves and authenticates again with the same token while the game goes on; resolves once it has received the last message replayed.
async function reconnect(party: Party, token: string, lastReplayed: string): Promise<Party> {
    await leave(party);
    return connect("buzzer", token, lastReplayed);
}

async function startGame(quizId: string, participants: string[]): Promise<void> {
    const headers = { authorization: "Bearer admin-token" };
    const created = await server.inject({ method: "POST", url: "/api/v1/games", headers, payload: { quiz_id: quizId, participants } });
    const buzzers = parties.filter(party => party.role === "buzzer" && party.client.socket.readyState === WebSocket.OPEN);
    const marks = buzzers.map(party => party.client.inbox.length);
    await server.inject({ method: "POST", url: `/api/v1/games/${created.json<{ id: string }>().id}/start`, headers });
    await Promise.all(buzzers.map((party, index) => arrival(party.client, "game_started", marks[index] as number)));
}

// The timer expires: the clock is moved to its end first.
function expire(index: number, atMs: number): void {
    nowMs = atMs;
    scheduler.timer(index).callback();
}

function lastTimerOf(delayMs: number): number {
    return scheduler.timers.map(timer => timer.delayMs).lastIndexOf(delayMs);
}

// The clients of the scripted game; a buzzer that connects again takes the place of its former connection.
interface Table {
    master: Party;
    alice: Party;
    bob: Party;
    carl: Party;
}

// Before the game: the admin and three buzzers connect, ask for the state, and the admin is refused a title.
async function beforeTheGame(): Promise<Table> {
    const master = await connect("admin");
    await askState(master);
    const alice = await connect("buzzer");
    const bob = await connect("buzzer", "buzzer-02-token");
    const carl = await connect("buzzer", "buzzer-03-token");
    await askState(alice);
    await exchange(master, example("admin", "trigger_title"), [[master, "error"]]);
    return { master, alice, bob, carl };
}

// The admin is refused each field of a system sound, a jingle and a media, each an example of the file with that field changed, then plays a system sound and a jingle.
async function soundsAndRefusals({ master, alice, bob }: Table): Promise<void> {
    const systemSound = example("admin", "trigger_system_sound");
    const jingle = example("admin", "play_sound");
    const media = example("admin", "trigger_media");
    const refused = [
        { ...systemSound, sound_id: "NOT_A_SOUND" }, { ...systemSound, sound_id: 42 }, { ...systemSound, targets: "quiz_buzzer_01" },
        { ...jingle, sound_id: "019d9a00-0000-7000-8000-00000000a0ff" }, { ...media, media: "sound" }, { ...media, media: "video" }
    ];
    for (const message of refused) {
        await exchange(master, message, [[master, "error"]]);
    }
    await exchange(master, systemSound, [[alice, "play_system_sound"]]);
    await exchange(master, jingle, [[bob, "play_sound_url"]]);
}

const toEach = (parties: Party[], type: string): Array<[Party, string]> => parties.map(party => [party, type]);

// The game starts on the MCQ: a ranking and the image of the question before its title; the buzzer without a seat comes back once the image is announced.
async function beforeTheMcq(table: Table): Promise<void> {
    const { master, alice, bob, carl } = table;
    await startGame(QUIZ_ID, ["Alice", "Bob"]);
    await askState(master);
    await exchange(master, example("admin", "trigger_intermediate_ranking"), toEach([master, alice, bob, carl], "intermediate_ranking"));
    await exchange(master, example("admin", "trigger_media"), toEach([master, alice, bob, carl], "question_media"));
    table.carl = await reconnect(carl, "buzzer-03-token", "question_media");
    await soundsAndRefusals(table);
}

// The title and the choices of the MCQ, Bob's buzzer comes back, the answers, the end of the timer and the correction.
async function mcqQuestion(table: Table): Promise<void> {
    const { master, alice } = table;
    await exchange(master, example("admin", "trigger_title"), toEach([master, table.carl], "question_title"));
    await askState(master);
    nowMs += 1000;
    await exchange(master, example("admin", "trigger_choices"), toEach([master, table.carl], "question_choices"));
    const choicesAt = nowMs;
    await askState(master);
    await askState(alice);
    nowMs += 3000;
    table.bob = await reconnect(table.bob, "buzzer-02-token", "question_choices");
    nowMs += 2500;
    const tickMark = master.client.inbox.length;
    // The first tick is the timer scheduled just before the end of the question: the delay of grace of a buzzer that left is of the same 5 s.
    expire(lastTimerOf(MCQ_TIME_LIMIT_MS) - 1, nowMs);
    await arrival(master.client, "timer_tick", tickMark);
    await exchange(alice, example("buzzer", "answer"), [[alice, "answer_received"], [master, "player_answered"]]);
    await exchange(master, example("admin", "trigger_correction"), [[master, "error"]]);
    nowMs += 1500;
    await exchange(table.bob, { ...example("buzzer", "answer"), value: "B" }, [[table.bob, "answer_received"], [master, "all_answered"]]);
    const mark = master.client.inbox.length;
    expire(lastTimerOf(MCQ_TIME_LIMIT_MS), choicesAt + MCQ_TIME_LIMIT_MS);
    await arrival(master.client, "timer_end", mark);
    await exchange(master, example("admin", "trigger_correction"), [[master, "question_result_summary"], [alice, "question_result"], [table.bob, "question_result"]]);
    await askState(master);
}

// The SPEED question opens on its title: Bob buzzes and is invalidated, the buzzer without a seat comes back meanwhile, then Alice buzzes and is validated.
// The next question ends the game.
async function speedQuestion(table: Table): Promise<void> {
    const { master, alice, bob } = table;
    await exchange(master, example("admin", "trigger_next_question"), []);
    await exchange(master, example("admin", "trigger_title"), toEach([master, alice], "question_open"));
    await askState(master);
    nowMs += 1200;
    await exchange(bob, example("buzzer", "buzz"), [[bob, "buzz_accepted"], [master, "buzz_locked"], [alice, "buzz_locked"]]);
    await askState(master);
    await askState(alice);
    nowMs += 2000;
    table.carl = await reconnect(table.carl, "buzzer-03-token", "buzz_locked");
    await exchange(master, example("admin", "invalidate_answer"), [[bob, "buzz_invalidated"], ...toEach([master, alice, table.carl], "buzz_unlocked")]);
    nowMs += 800;
    await exchange(alice, example("buzzer", "buzz"), [[alice, "buzz_accepted"], [master, "buzz_locked"]]);
    await exchange(master, example("admin", "validate_answer"), [[master, "question_result_summary"], [alice, "question_result"]]);
    await exchange(master, example("admin", "trigger_next_question"), toEach([master, alice, bob, table.carl], "game_completed"));
    await askState(master);
}

// A game whose write of the title SQLite refuses, three times: it is in error, and the admin is told, alone.
async function gameInError({ master }: Table): Promise<void> {
    await startGame(QUIZ_ID, ["Alice"]);
    database.exec("CREATE TRIGGER refuse_title BEFORE UPDATE ON T_GAME_GAM WHEN NEW.GAM_STATUS = 'QUESTION_TITLE' BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END");
    await exchange(master, example("admin", "trigger_title"), [[master, "error"]]);
    database.exec("DROP TRIGGER refuse_title");
}

// A game started and abandoned by the deletion of the game: every buzzer and the admin are told.
async function abandonedGame({ master, alice, bob, carl }: Table): Promise<void> {
    const headers = { authorization: "Bearer admin-token" };
    await startGame(QUIZ_ID, ["Alice"]);
    const marks = [master, alice, bob, carl].map(party => party.client.inbox.length);
    const active = await server.inject({ method: "GET", url: "/api/v1/games", headers });
    const [game] = active.json<{ data: Array<{ id: string, status: string }> }>().data.filter(candidate => candidate.status === "OPEN");
    await server.inject({ method: "DELETE", url: `/api/v1/games/${(game as { id: string }).id}`, headers });
    await Promise.all([master, alice, bob, carl].map((party, index) => arrival(party.client, "game_abandoned", marks[index] as number)));
}

// A game with no question refuses its title; the hub refuses three renewals of a token and a renewal without a token, each client renews its own, then the hub warns and closes on expiry.
async function tokens(table: Table): Promise<void> {
    const { master, alice } = table;
    await startGame(EMPTY_QUIZ_ID, ["Alice"]);
    await exchange(master, example("admin", "trigger_title"), [[master, "error"]]);
    for (const token of ["buzzer-02-token", "unknown-token", EXPIRED_TOKEN]) {
        const refused = table.carl;
        await leave(refused, () => refused.client.socket.send(JSON.stringify({ ...example("buzzer", "auth_refresh"), token })));
        table.carl = await connect("buzzer", "buzzer-03-token");
    }
    await exchange(table.alice, { ...example("buzzer", "auth_refresh"), token: 42 }, [[table.alice, "error"]]);
    await exchange(master, { ...example("admin", "auth_refresh"), token: 42 }, [[master, "error"]]);
    const expirationMs = nowMs + TOKEN_LIFETIME_MS;
    const adminTimers = scheduler.timers.length;
    await exchange(master, example("admin", "auth_refresh"), [[master, "auth_success"]]);
    const aliceTimers = scheduler.timers.length;
    await exchange(alice, example("buzzer", "auth_refresh"), [[alice, "auth_success"]]);
    const marks = [master, alice].map(party => party.client.inbox.length);
    expire(adminTimers, expirationMs - 300_000);
    expire(aliceTimers, expirationMs - 300_000);
    await Promise.all([master, alice].map((party, index) => arrival(party.client, "token_expiring_soon", marks[index] as number)));
    await leave(alice, () => expire(aliceTimers + 1, expirationMs));
    const adminEnded = closed(master.client.socket);
    expire(adminTimers + 1, expirationMs);
    await adminEnded;
}

async function playTheGame(): Promise<void> {
    const table = await beforeTheGame();
    await beforeTheMcq(table);
    await mcqQuestion(table);
    await speedQuestion(table);
    await gameInError(table);
    await abandonedGame(table);
    await tokens(table);
    await Promise.all(parties.map(party => {
        party.client.socket.close();
        return closed(party.client.socket);
    }));
}

// What tells two messages of a type apart: the code and the text of an error, the fields of any other message and the status of the game it tells.
function shapeOf(message: HubMessage): string {
    if (message.type === "error") {
        return `${String(message.code)} ${String(message.message)}`;
    }
    const fields = Object.keys(message).sort().join(",");
    return typeof message.status === "string" ? `${fields} ${message.status}` : fields;
}

// The first message of each type and shape that the clients of each role received, the admin's first, in the order they were received.
function hubReferences(): Reference[] {
    const found = new Map<string, Reference>();
    for (const role of ["admin", "buzzer"] as const) {
        parties.filter(party => party.role === role).flatMap(party => party.client.inbox).forEach(message => {
            const key = `${role} ${message.type} ${shapeOf(message)}`;
            if (!found.has(key)) {
                found.set(key, { type: message.type, from: "hub", to: role, example: message });
            }
        });
    }
    return [...found.values()];
}

// The file as the test writes it: the messages of the clients as they are read, then the messages of the hub as they were received.
function serialized(): string {
    const clientMessages = references.messages.filter(message => message.to === "hub");
    return `${JSON.stringify({ messages: [...clientMessages, ...hubReferences()] }, null, 2)}\n`;
}

// What production sends and accepts, read in its sources: the type of each message it builds, the code of each error it sends, the type of each message
// of a client it reads. An error code is read as the source writes it: the string, or the name of its constant, which error-codes.ts gives the name of its value.
// The two labels of the roles are written as the keys of a map of roles, as the types that a client may send are: they are no message.
const HUB_TYPE = /type: "([a-z_]+)"/g;
const ERROR_CODE = /type: "error", code: (?:"([A-Z_]+)"|([A-Z][A-Z_]*))/g;
const CLIENT_TYPE = /\["([a-z_]+)", UserRole\.|\.type [!=]== "([a-z_]+)"/g;
const ROLE_LABELS = [UserRole.ADMIN, UserRole.PLAYER].map(toRoleLabel);

interface Vocabulary {
    hub: Set<string>;
    errors: Set<string>;
    clients: Set<string>;
}

const matchesOf = (sources: string[], pattern: RegExp): string[] =>
    sources.flatMap(source => [...source.matchAll(pattern)].map(match => match[1] ?? match[2] as string));

function spokenBy(sources: string[]): Vocabulary {
    return {
        hub: new Set(matchesOf(sources, HUB_TYPE)),
        errors: new Set(matchesOf(sources, ERROR_CODE)),
        clients: new Set(matchesOf(sources, CLIENT_TYPE).filter(type => !ROLE_LABELS.includes(type as Role)))
    };
}

function writtenIn(file: References): Vocabulary {
    const fromHub = file.messages.filter(message => message.from === "hub");
    return {
        hub: new Set(fromHub.map(message => message.type)),
        errors: new Set(fromHub.filter(message => message.type === "error").map(message => String(message.example.code))),
        clients: new Set(file.messages.filter(message => message.to === "hub").map(message => message.type))
    };
}

// What production sends or accepts and the file does not hold.
function missingFrom(file: References, sources: string[]): string[] {
    const spoken = spokenBy(sources);
    const written = writtenIn(file);
    const missing = (kind: keyof Vocabulary) => [...spoken[kind]].filter(word => !written[kind].has(word)).map(word => `${kind} ${word}`);
    return [...missing("hub"), ...missing("errors"), ...missing("clients")];
}

// The sources of production: every TypeScript file of src but the tests and their support.
function productionSources(): string[] {
    const src = join(ROOT, "src");
    return readdirSync(src, { recursive: true, encoding: "utf8" })
        .filter(path => path.endsWith(".ts") && !path.endsWith(".test.ts") && !path.startsWith("test-support"))
        .map(path => readFileSync(join(src, path), "utf8"));
}

// A file that holds a message of the hub, an error code and a message of a client.
const HELD: References = {
    messages: [
        { type: "auth_success", from: "hub", to: "buzzer", example: { type: "auth_success" } },
        { type: "error", from: "hub", to: "admin", example: { type: "error", code: "INVALID_STATE" } },
        { type: "buzz", from: "buzzer", to: "hub", example: { type: "buzz" } }
    ]
};

describe("The reference messages of the WebSocket protocol, docs/protocol/messages.json", () => {
    it("are the messages that the hub sends in a scripted game, in which it accepts every message of a client that the file holds", async () => {
        await playTheGame();

        expect(references.messages.filter(message => message.to === "hub" && !sent.has(message))).toEqual([]);
        await expect(serialized()).toMatchFileSnapshot(REFERENCES_FILE);
    }, 30_000);

    it("hold every type of message and every error code that production sends, and every type of message of a client that it accepts", () => {
        expect(missingFrom(readReferences(), productionSources())).toEqual([]);
    });

    it.each([
        ["a type of message that the hub sends", `socket.send(JSON.stringify({ type: "new_news" }));`, ["hub new_news"]],
        ["an error code named by its constant", `const REFUSED = { type: "error", code: ANSWERS_PENDING, message: "No." };`, ["errors ANSWERS_PENDING"]],
        ["an error code written as a string", `const REFUSED = { type: "error", code: "NEW_CODE", message: "No." };`, ["errors NEW_CODE"]],
        ["a type of message that a role may send", `["new_request", UserRole.ADMIN],`, ["clients new_request"]],
        ["a type of message that any client may send", `if (message.type === "new_request") {`, ["clients new_request"]],
        ["a type of message that a client must send first", `if (message?.type !== "new_request") {`, ["clients new_request"]]
    ])("fail on %s that the file does not hold", (_what, source, missing) => {
        expect(missingFrom(HELD, [source])).toEqual(missing);
    });

    it.each([
        ["a type of message that the hub sends", `socket.send(JSON.stringify({ type: "auth_success" }));`],
        ["an error code", `const REFUSED = { type: "error", code: INVALID_STATE, message: "No." };`],
        ["a type of message that a role may send", `["buzz", UserRole.PLAYER],`],
        ["the label of a role, which is no message", `["admin", UserRole.ADMIN],`],
        ["the type of an error that is not an error code", `error: { type: "error", code: string, message: string };`],
        ["a typeof", `typeof type === "string"`]
    ])("pass on %s that the file holds or that is not a message", (_what, source) => {
        expect(missingFrom(HELD, [source])).toEqual([]);
    });
});
