import { beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { SqliteGameRepository } from "./sqlite-game-repository";
import { buzzerSubOf } from "./buzzer-sub";
import { participantOrderOf } from "./participant-order";
import { GameId, gameIdOf } from "./game-id";
import { questionIdOf } from "../questions/question-id";
import { questionResultIdOf } from "./question-result-id";
import { InvalidTransitionError } from "./invalid-transition-error";
import { NotFoundError } from "../common/not-found-error";
import { Game } from "./game.interface";
import { QuestionResult } from "./game-pilot-repository.interface";
import { letter, NO_ANSWER, SPEED_WIN } from "../test-support/recorded-answers";
import { SqliteQuizRepository } from "../quizzes/sqlite-quiz-repository";
import { SqliteQuestionRepository } from "../questions/sqlite-question-repository";
import { SqliteThemeRepository } from "../themes/sqlite-theme-repository";
import { quizIdOf } from "../quizzes/quiz-id";

const QUIZ_ID = quizIdOf("019d6cdd-30db-7437-ac57-5826c0695222");
const OTHER_QUIZ_ID = quizIdOf("019d6cdd-30db-7437-ac57-5826c0695333");
const GAME_ID = gameIdOf("019d9a00-0000-7000-8000-000000000001");
const OTHER_GAME_ID = gameIdOf("019d9a00-0000-7000-8000-000000000002");
const THEME_ID = "019d6cdd-0000-7000-8000-0000000000a1";
const WRITTEN_AT = "2026-11-28T11:00:00.000Z";
const QUESTION_ID = questionIdOf("019d6cdd-0000-7000-8000-000000000001");
const OTHER_QUESTION_ID = questionIdOf("019d6cdd-0000-7000-8000-000000000002");

const ACTIVE_STATUSES = ["PENDING", "OPEN", "QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED", "QUESTION_CLOSED"];
const FINAL_STATUSES = ["COMPLETED", "IN_ERROR"];

let database: Database.Database;
let repository: SqliteGameRepository;

function gameOf(overrides: Partial<Game> = {}): Game {
    return {
        id: GAME_ID,
        quiz_id: QUIZ_ID,
        status: "PENDING",
        created_at: "2026-11-28T10:00:00.000Z",
        last_updated_at: null,
        participants: [{ order: 1, name: "Alice" }, { order: 2, name: "Bob" }, { order: 3, name: "Charlie" }],
        ...overrides
    };
}

// A game written as a later slice will leave it, without going through the repository under test.
function insertRowWithStatus(id: string, status: string): void {
    database.prepare("INSERT INTO T_GAME_GAM (GAM_ID, GAM_QUIZ_ID, GAM_STATUS, GAM_CREATED_AT) VALUES (?, ?, ?, ?)")
        .run(id, QUIZ_ID, status, "2026-11-28T09:00:00.000Z");
}

// A game written with the creation date and the participants it is given, whatever its status, without going through the repository under test.
function insertGame(id: string, createdAt: string, status = "COMPLETED", participantNames: string[] = [], quizId = QUIZ_ID): void {
    database.prepare("INSERT INTO T_GAME_GAM (GAM_ID, GAM_QUIZ_ID, GAM_STATUS, GAM_CREATED_AT) VALUES (?, ?, ?, ?)").run(id, quizId, status, createdAt);
    participantNames.forEach((name, index) => database.prepare("INSERT INTO T_GAME_PARTICIPANT_GPA (GPA_GAME_ID, GPA_NAME, GPA_ORDER) VALUES (?, ?, ?)").run(id, name, index + 1));
}

function countOf(table: string): unknown {
    return database.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get();
}

beforeEach(() => {
    database = new Database(":memory:");
    new SqliteQuizRepository(database);
    database.prepare("INSERT INTO T_QUIZ_QUZ (QUZ_ID, QUZ_NAME, QUZ_CREATED_AT) VALUES (?, ?, ?)").run(QUIZ_ID, "Culture générale", "2026-11-28T08:00:00.000Z");
    database.prepare("INSERT INTO T_QUIZ_QUZ (QUZ_ID, QUZ_NAME, QUZ_CREATED_AT) VALUES (?, ?, ?)").run(OTHER_QUIZ_ID, "Histoire de France", "2026-11-28T08:00:00.000Z");
    repository = new SqliteGameRepository(database);
    new SqliteThemeRepository(database).insert({ id: THEME_ID, name: "Géographie", created_at: "2026-11-28T08:00:00.000Z", last_updated_at: null });
    const questions = new SqliteQuestionRepository(database);
    [QUESTION_ID, OTHER_QUESTION_ID].forEach((id, position) => questions.insert({
        id, type: "MCQ", theme_id: THEME_ID, title: `Question number ${position}`, choices: ["Paris", "Lyon", "Marseille", "Toulouse"], correct_answer: "Paris",
        level: 1, time_limit: 30, points: 10, image_path: null, audio_path: null, created_at: "2026-11-28T08:00:00.000Z", last_updated_at: null
    }));
});

describe("US-010/schema - SqliteGameRepository creates its three tables", () => {
    it("should create T_GAME_ANSWER_GAA, T_GAME_GAM and T_GAME_PARTICIPANT_GPA", () => {
        const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'T_GAME%' ORDER BY name").pluck().all();

        expect(tables).toEqual(["T_GAME_ANSWER_GAA", "T_GAME_GAM", "T_GAME_PARTICIPANT_GPA"]);
    });
    it("should give T_GAME_ANSWER_GAA the nine columns of US-011", () => {
        const columns = database.prepare("SELECT name FROM pragma_table_info('T_GAME_ANSWER_GAA')").pluck().all();

        expect(columns).toEqual([
            "GAA_ID", "GAA_GAME_ID", "GAA_QUESTION_ID", "GAA_PARTICIPANT_ORDER", "GAA_ANSWER", "GAA_TIME_MS", "GAA_POINTS_EARNED", "GAA_CUMULATIVE_SCORE", "GAA_CREATED_AT"
        ]);
    });
    it.each([...ACTIVE_STATUSES, ...FINAL_STATUSES])("should let a game be written with the status %s", (status) => {
        expect(() => insertRowWithStatus(GAME_ID, status)).not.toThrow();
    });
    it("should refuse a game written with a status the machine does not know", () => {
        expect(() => insertRowWithStatus(GAME_ID, "PAUSED")).toThrow();
    });
});

describe("US-010/CA-1, CA-2 and CA-4 - SqliteGameRepository.insertIfNoActiveGame(game) stores the game", () => {
    it("should store the id, the quiz, the status, the creation date, a null last update date and a first question index of 0", () => {
        repository.insertIfNoActiveGame(gameOf());

        const rows = database.prepare("SELECT GAM_ID, GAM_QUIZ_ID, GAM_STATUS, GAM_CURRENT_QUESTION_INDEX, GAM_CREATED_AT, GAM_LAST_UPDATED_AT FROM T_GAME_GAM").all();
        expect(rows).toEqual([{
            GAM_ID: GAME_ID, GAM_QUIZ_ID: QUIZ_ID, GAM_STATUS: "PENDING", GAM_CURRENT_QUESTION_INDEX: 0,
            GAM_CREATED_AT: "2026-11-28T10:00:00.000Z", GAM_LAST_UPDATED_AT: null
        }]);
    });
    it("should answer true when it stores the game", () => {
        expect(repository.insertIfNoActiveGame(gameOf())).toBe(true);
    });
});

describe("US-010/CA-10 - SqliteGameRepository.insertIfNoActiveGame(game) stores the participants with their order", () => {
    it("should store each participant under the game, with its order and no buzzer", () => {
        repository.insertIfNoActiveGame(gameOf({ participants: [{ order: 1, name: "Zoé" }, { order: 2, name: "Alice" }] }));

        const rows = database.prepare("SELECT GPA_GAME_ID, GPA_NAME, GPA_ORDER, GPA_BUZZER_SUB FROM T_GAME_PARTICIPANT_GPA ORDER BY GPA_ORDER").all();
        expect(rows).toEqual([
            { GPA_GAME_ID: GAME_ID, GPA_NAME: "Zoé", GPA_ORDER: 1, GPA_BUZZER_SUB: null },
            { GPA_GAME_ID: GAME_ID, GPA_NAME: "Alice", GPA_ORDER: 2, GPA_BUZZER_SUB: null }
        ]);
    });
});

describe("US-010/CA-7 - SqliteGameRepository.insertIfNoActiveGame(game) keeps a single active game", () => {
    it.each(ACTIVE_STATUSES)("should answer false and store nothing when a game is %s", (status) => {
        insertRowWithStatus(OTHER_GAME_ID, status);

        const stored = repository.insertIfNoActiveGame(gameOf());

        expect(stored).toBe(false);
        expect(countOf("T_GAME_GAM")).toBe(1);
        expect(countOf("T_GAME_PARTICIPANT_GPA")).toBe(0);
    });
    it.each(FINAL_STATUSES)("should store the game when the only other game is %s", (status) => {
        insertRowWithStatus(OTHER_GAME_ID, status);

        const stored = repository.insertIfNoActiveGame(gameOf());

        expect(stored).toBe(true);
        expect(countOf("T_GAME_GAM")).toBe(2);
    });
});

describe("US-010/CA-1 - SqliteGameRepository.insertIfNoActiveGame(game) writes all or nothing", () => {
    it("should leave neither the game nor any participant when a participant cannot be stored", () => {
        const sameNameTwice = gameOf({ participants: [{ order: 1, name: "Alice" }, { order: 2, name: "Alice" }] });

        expect(() => repository.insertIfNoActiveGame(sameNameTwice)).toThrow();

        expect(countOf("T_GAME_GAM")).toBe(0);
        expect(countOf("T_GAME_PARTICIPANT_GPA")).toBe(0);
    });
});

describe("US-010/CA-19 - SqliteGameRepository.getById(id) reads a game", () => {
    it("should return the game as it was stored, with its six fields and its participants", () => {
        repository.insertIfNoActiveGame(gameOf());

        expect(repository.getById(GAME_ID)).toEqual(gameOf());
    });
});

describe("US-010/CA-20 - SqliteGameRepository.getById(id) answers undefined for a game that is not stored", () => {
    it("should return undefined for an id that is not the id of a game, whether or not another game is stored", () => {
        expect(repository.getById(GAME_ID)).toBeUndefined();

        repository.insertIfNoActiveGame(gameOf());

        expect(repository.getById(OTHER_GAME_ID)).toBeUndefined();
    });
});

describe("US-010/CA-18 - SqliteGameRepository.getById(id) lists the participants by their order", () => {
    it("should list the participants by order, whatever the order they were written in and whatever their names", () => {
        insertRowWithStatus(GAME_ID, "PENDING");
        const insertParticipant = database.prepare("INSERT INTO T_GAME_PARTICIPANT_GPA (GPA_GAME_ID, GPA_NAME, GPA_ORDER) VALUES (?, ?, ?)");
        insertParticipant.run(GAME_ID, "Alice", 3);
        insertParticipant.run(GAME_ID, "Zoé", 1);
        insertParticipant.run(GAME_ID, "Bob", 2);

        expect(repository.getById(GAME_ID)?.participants).toEqual([{ order: 1, name: "Zoé" }, { order: 2, name: "Bob" }, { order: 3, name: "Alice" }]);
    });
});

describe("US-010/CA-19 - SqliteGameRepository.getById(id) reads the game of the id among the others", () => {
    it("should return the status and the last update date of the game asked for, with its participants only", () => {
        repository.insertIfNoActiveGame(gameOf({ id: OTHER_GAME_ID, participants: [{ order: 1, name: "Zoé" }] }));
        database.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'COMPLETED', GAM_LAST_UPDATED_AT = ? WHERE GAM_ID = ?").run("2026-11-28T11:30:00.000Z", OTHER_GAME_ID);
        repository.insertIfNoActiveGame(gameOf());

        expect(repository.getById(OTHER_GAME_ID)).toEqual(gameOf({
            id: OTHER_GAME_ID, status: "COMPLETED", last_updated_at: "2026-11-28T11:30:00.000Z", participants: [{ order: 1, name: "Zoé" }]
        }));
        expect(repository.getById(GAME_ID)).toEqual(gameOf());
    });
});

function buzzerSubsByOrder(gameId: string): unknown {
    return database.prepare("SELECT GPA_ORDER, GPA_BUZZER_SUB FROM T_GAME_PARTICIPANT_GPA WHERE GPA_GAME_ID = ? ORDER BY GPA_ORDER").all(gameId);
}

describe("US-010/CA-59 - SqliteGameRepository.start(id, startedAt, assignments) opens the game", () => {
    it("should set the status to OPEN and the last update date, and keep the creation date", () => {
        repository.insertIfNoActiveGame(gameOf());

        repository.start(GAME_ID, "2026-11-28T10:05:00.000Z", []);

        expect(repository.getById(GAME_ID)).toEqual(gameOf({ status: "OPEN", last_updated_at: "2026-11-28T10:05:00.000Z" }));
    });
});

describe("US-010/CA-65 to CA-67 - SqliteGameRepository.start(id, startedAt, assignments) stores the buzzer of each participant", () => {
    it("should store the subject of the buzzer assigned to each participant of the game, and leave the others without buzzer", () => {
        repository.insertIfNoActiveGame(gameOf());

        repository.start(GAME_ID, "2026-11-28T10:05:00.000Z", [{ order: 1, sub: buzzerSubOf("sub-A") }, { order: 2, sub: buzzerSubOf("sub-B") }]);

        expect(buzzerSubsByOrder(GAME_ID)).toEqual([
            { GPA_ORDER: 1, GPA_BUZZER_SUB: "sub-A" }, { GPA_ORDER: 2, GPA_BUZZER_SUB: "sub-B" }, { GPA_ORDER: 3, GPA_BUZZER_SUB: null }
        ]);
    });
    it("should leave the participants of another game, and the other game itself, untouched", () => {
        repository.insertIfNoActiveGame(gameOf({ id: OTHER_GAME_ID, participants: [{ order: 1, name: "Zoé" }] }));
        database.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'COMPLETED' WHERE GAM_ID = ?").run(OTHER_GAME_ID);
        repository.insertIfNoActiveGame(gameOf());

        repository.start(GAME_ID, "2026-11-28T10:05:00.000Z", [{ order: 1, sub: buzzerSubOf("sub-A") }]);

        expect(buzzerSubsByOrder(OTHER_GAME_ID)).toEqual([{ GPA_ORDER: 1, GPA_BUZZER_SUB: null }]);
        expect(repository.getById(OTHER_GAME_ID)?.status).toBe("COMPLETED");
        expect(repository.getById(OTHER_GAME_ID)?.last_updated_at).toBeNull();
    });
});

describe("US-010/CA-59 and CA-65 - SqliteGameRepository.start(id, startedAt, assignments) writes all or nothing", () => {
    it("should leave the game PENDING and every participant without buzzer when a buzzer cannot be stored", () => {
        repository.insertIfNoActiveGame(gameOf());

        expect(() => repository.start(GAME_ID, "2026-11-28T10:05:00.000Z", [{ order: 1, sub: buzzerSubOf("sub-A") }, { order: 2, sub: buzzerSubOf("sub-A") }])).toThrow();

        expect(repository.getById(GAME_ID)).toEqual(gameOf());
        expect(buzzerSubsByOrder(GAME_ID)).toEqual([
            { GPA_ORDER: 1, GPA_BUZZER_SUB: null }, { GPA_ORDER: 2, GPA_BUZZER_SUB: null }, { GPA_ORDER: 3, GPA_BUZZER_SUB: null }
        ]);
    });
});

describe("US-010/CA-22 and CA-30 - SqliteGameRepository.replaceParticipants(id, participants, updatedAt) replaces the participants of the game", () => {
    it("should store the new participants in place of the old ones, with their order, set the last update date, and keep the rest of the game", () => {
        repository.insertIfNoActiveGame(gameOf());

        repository.replaceParticipants(GAME_ID, [{ order: 1, name: "Zoé" }, { order: 2, name: "Charlie" }], "2026-11-28T10:20:00.000Z");

        expect(repository.getById(GAME_ID)).toEqual(gameOf({ last_updated_at: "2026-11-28T10:20:00.000Z", participants: [{ order: 1, name: "Zoé" }, { order: 2, name: "Charlie" }] }));
    });
});

describe("US-010/CA-30 - SqliteGameRepository.replaceParticipants(id, participants, updatedAt) writes the game it is given only", () => {
    it("should leave another game and its participants untouched", () => {
        insertGame(OTHER_GAME_ID, "2026-11-27T10:00:00.000Z", "COMPLETED", ["Zoé", "Yann"]);
        repository.insertIfNoActiveGame(gameOf());
        const other = repository.getById(OTHER_GAME_ID);

        repository.replaceParticipants(GAME_ID, [{ order: 1, name: "Alice" }], "2026-11-28T10:20:00.000Z");

        expect(repository.getById(OTHER_GAME_ID)).toEqual(other);
        expect(other?.participants).toHaveLength(2);
    });
});

describe("US-010/CA-30 - SqliteGameRepository.replaceParticipants(id, participants, updatedAt) writes all or nothing", () => {
    it("should keep the old participants and the last update date when a new participant cannot be stored", () => {
        repository.insertIfNoActiveGame(gameOf());

        expect(() => repository.replaceParticipants(GAME_ID, [{ order: 1, name: "Zoé" }, { order: 2, name: "Zoé" }], "2026-11-28T10:20:00.000Z")).toThrow();

        expect(repository.getById(GAME_ID)).toEqual(gameOf());
    });
});

describe("US-010/CA-37 - SqliteGameRepository.renameParticipants(id, participants, updatedAt) renames the participants given", () => {
    it("should give each participant of the order given its new name, set the last update date, and keep the other participants and the rest of the game", () => {
        repository.insertIfNoActiveGame(gameOf());

        repository.renameParticipants(GAME_ID, [{ order: 2, name: "Robert" }], "2026-11-28T10:20:00.000Z");

        expect(repository.getById(GAME_ID)).toEqual(gameOf({ last_updated_at: "2026-11-28T10:20:00.000Z", participants: [{ order: 1, name: "Alice" }, { order: 2, name: "Robert" }, { order: 3, name: "Charlie" }] }));
    });
});

describe("US-010/CA-40 - SqliteGameRepository.renameParticipants(id, participants, updatedAt) judges the uniqueness of the names once every name is given", () => {
    it("should exchange the names of two participants in one call, which the unique name of the game would refuse one rename at a time", () => {
        repository.insertIfNoActiveGame(gameOf());

        repository.renameParticipants(GAME_ID, [{ order: 1, name: "Bob" }, { order: 2, name: "Alice" }], "2026-11-28T10:20:00.000Z");

        expect(repository.getById(GAME_ID)?.participants).toEqual([{ order: 1, name: "Bob" }, { order: 2, name: "Alice" }, { order: 3, name: "Charlie" }]);
    });
});

describe("US-010/CA-37 - SqliteGameRepository.renameParticipants(id, participants, updatedAt) writes the game it is given only, all or nothing", () => {
    it("should leave another game, its participant of the same order and its last update date untouched", () => {
        insertGame(OTHER_GAME_ID, "2026-11-27T10:00:00.000Z", "COMPLETED", ["Zoé", "Yann"]);
        repository.insertIfNoActiveGame(gameOf());
        const other = repository.getById(OTHER_GAME_ID);

        repository.renameParticipants(GAME_ID, [{ order: 2, name: "Robert" }], "2026-11-28T10:20:00.000Z");

        expect(repository.getById(OTHER_GAME_ID)).toEqual(other);
        expect(other?.participants).toEqual([{ order: 1, name: "Zoé" }, { order: 2, name: "Yann" }]);
    });
    it("should keep every name and the last update date when a new name cannot be stored", () => {
        repository.insertIfNoActiveGame(gameOf());

        expect(() => repository.renameParticipants(GAME_ID, [{ order: 1, name: "Zoé" }, { order: 2, name: "Charlie" }], "2026-11-28T10:20:00.000Z")).toThrow();

        expect(repository.getById(GAME_ID)).toEqual(gameOf());
    });
});

describe("US-011/CA-2 - SqliteGameRepository.getActive() reads the active game with its status and its current question index", () => {
    it.each(ACTIVE_STATUSES)("should return the id, the quiz, the status %s and the current question index of the active game", (status) => {
        insertRowWithStatus(GAME_ID, status);
        database.prepare("UPDATE T_GAME_GAM SET GAM_CURRENT_QUESTION_INDEX = 3 WHERE GAM_ID = ?").run(GAME_ID);

        expect(repository.getActive()).toEqual({ id: GAME_ID, quiz_id: QUIZ_ID, status, current_question_index: 3 });
    });
    it("should return a current question index of 0 for a game that has just been created", () => {
        repository.insertIfNoActiveGame(gameOf());

        expect(repository.getActive()).toEqual({ id: GAME_ID, quiz_id: QUIZ_ID, status: "PENDING", current_question_index: 0 });
    });
    it("should return undefined when no game is stored", () => {
        expect(repository.getActive()).toBeUndefined();
    });
    it.each(FINAL_STATUSES)("should return undefined when the only game is %s", (status) => {
        insertRowWithStatus(GAME_ID, status);

        expect(repository.getActive()).toBeUndefined();
    });
    it.each(FINAL_STATUSES)("should return the active game, not the %s one stored before it", (status) => {
        insertRowWithStatus(OTHER_GAME_ID, status);
        insertRowWithStatus(GAME_ID, "OPEN");

        expect(repository.getActive()?.id).toBe(GAME_ID);
    });
});

describe("US-011/CA-2 - SqliteGameRepository.transition(id, status, updatedAt) persists the status of the game", () => {
    it("should set the status and the last update date, and keep the creation date, the quiz, the question index and the participants", () => {
        repository.insertIfNoActiveGame(gameOf({ status: "OPEN" }));
        database.prepare("UPDATE T_GAME_GAM SET GAM_CURRENT_QUESTION_INDEX = 4 WHERE GAM_ID = ?").run(GAME_ID);

        repository.transition(GAME_ID, "QUESTION_TITLE", "2026-11-29T10:05:00.000Z");

        expect(repository.getById(GAME_ID)).toEqual(gameOf({ status: "QUESTION_TITLE", last_updated_at: "2026-11-29T10:05:00.000Z" }));
        expect(repository.getActive()?.current_question_index).toBe(4);
    });
});

describe("US-011/CA-2 - SqliteGameRepository.transition(id, status, updatedAt) writes the game it is given only", () => {
    it("should leave another game untouched", () => {
        repository.insertIfNoActiveGame(gameOf({ id: OTHER_GAME_ID, participants: [{ order: 1, name: "Zoé" }] }));
        database.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'COMPLETED' WHERE GAM_ID = ?").run(OTHER_GAME_ID);
        repository.insertIfNoActiveGame(gameOf({ status: "OPEN" }));

        repository.transition(GAME_ID, "QUESTION_TITLE", "2026-11-29T10:05:00.000Z");

        expect(repository.getById(OTHER_GAME_ID)).toEqual(gameOf({ id: OTHER_GAME_ID, status: "COMPLETED", participants: [{ order: 1, name: "Zoé" }] }));
    });
});

describe("US-011/CA-14 and CA-22 - SqliteGameRepository.participantOfBuzzer(gameId, sub) resolves the buzzer assigned to a participant of the game", () => {
    it("should return the order and the name of the participant the buzzer was assigned to at the start", () => {
        repository.insertIfNoActiveGame(gameOf());
        repository.start(GAME_ID, "2026-11-29T10:00:00.000Z", [{ order: 1, sub: buzzerSubOf("sub-A") }, { order: 2, sub: buzzerSubOf("sub-B") }]);

        expect(repository.participantOfBuzzer(GAME_ID, buzzerSubOf("sub-B"))).toEqual({ order: 2, name: "Bob" });
    });
});

describe("US-011/CA-22 - SqliteGameRepository.participantOfBuzzer(gameId, sub) answers undefined for a buzzer that has no participant in the game", () => {
    it("should return undefined for a subject that was assigned to no participant, and for one assigned in another game only", () => {
        repository.insertIfNoActiveGame(gameOf({ id: OTHER_GAME_ID, participants: [{ order: 1, name: "Zoé" }] }));
        repository.start(OTHER_GAME_ID, "2026-11-29T09:00:00.000Z", [{ order: 1, sub: buzzerSubOf("sub-other") }]);
        database.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'COMPLETED' WHERE GAM_ID = ?").run(OTHER_GAME_ID);
        repository.insertIfNoActiveGame(gameOf());
        repository.start(GAME_ID, "2026-11-29T10:00:00.000Z", [{ order: 1, sub: buzzerSubOf("sub-A") }]);

        expect(repository.participantOfBuzzer(GAME_ID, buzzerSubOf("sub-unknown"))).toBeUndefined();
        expect(repository.participantOfBuzzer(GAME_ID, buzzerSubOf("sub-other"))).toBeUndefined();
        expect(repository.participantOfBuzzer(OTHER_GAME_ID, buzzerSubOf("sub-other"))).toEqual({ order: 1, name: "Zoé" });
    });
});

function resultOf(overrides: Partial<QuestionResult> = {}): QuestionResult {
    return {
        id: questionResultIdOf("019d9a00-0000-7000-8000-0000000000b1"), question_id: QUESTION_ID, participant_order: participantOrderOf(1), answer: letter("A"), time_ms: 3100, points_earned: 10, cumulative_score: 10, ...overrides
    };
}

// A question of the game saved as the pilot saves it, once the game is QUESTION_OPEN, whatever status the test left it in.
function closeOpenQuestion(gameId: GameId, results: QuestionResult[], closedAt: string): void {
    database.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'QUESTION_OPEN' WHERE GAM_ID = ?").run(gameId);
    repository.closeQuestion(gameId, results, closedAt);
}

describe("US-011/CA-33 and CA-34 - SqliteGameRepository.closeQuestion(gameId, results, closedAt) saves one row per result", () => {
    it("should store the id, the game, the question, the participant, the answer (the letter, SPEED_WIN or NULL), the time, the points, the cumulative score and the date of each result", () => {
        repository.insertIfNoActiveGame(gameOf({ status: "QUESTION_OPEN" }));

        repository.closeQuestion(GAME_ID, [
            resultOf(),
            resultOf({ id: questionResultIdOf("019d9a00-0000-7000-8000-0000000000b2"), participant_order: participantOrderOf(2), answer: NO_ANSWER, time_ms: 30000, points_earned: 0, cumulative_score: 25 }),
            resultOf({ id: questionResultIdOf("019d9a00-0000-7000-8000-0000000000b3"), participant_order: participantOrderOf(3), answer: SPEED_WIN, time_ms: 4100, points_earned: 20, cumulative_score: 20 })
        ], "2026-11-29T10:00:32.000Z");

        const rows = database.prepare("SELECT * FROM T_GAME_ANSWER_GAA ORDER BY GAA_PARTICIPANT_ORDER").all();
        expect(rows).toEqual([
            {
                GAA_ID: "019d9a00-0000-7000-8000-0000000000b1", GAA_GAME_ID: GAME_ID, GAA_QUESTION_ID: QUESTION_ID, GAA_PARTICIPANT_ORDER: 1, GAA_ANSWER: "A",
                GAA_TIME_MS: 3100, GAA_POINTS_EARNED: 10, GAA_CUMULATIVE_SCORE: 10, GAA_CREATED_AT: "2026-11-29T10:00:32.000Z"
            },
            {
                GAA_ID: "019d9a00-0000-7000-8000-0000000000b2", GAA_GAME_ID: GAME_ID, GAA_QUESTION_ID: QUESTION_ID, GAA_PARTICIPANT_ORDER: 2, GAA_ANSWER: null,
                GAA_TIME_MS: 30000, GAA_POINTS_EARNED: 0, GAA_CUMULATIVE_SCORE: 25, GAA_CREATED_AT: "2026-11-29T10:00:32.000Z"
            },
            {
                GAA_ID: "019d9a00-0000-7000-8000-0000000000b3", GAA_GAME_ID: GAME_ID, GAA_QUESTION_ID: QUESTION_ID, GAA_PARTICIPANT_ORDER: 3, GAA_ANSWER: "SPEED_WIN",
                GAA_TIME_MS: 4100, GAA_POINTS_EARNED: 20, GAA_CUMULATIVE_SCORE: 20, GAA_CREATED_AT: "2026-11-29T10:00:32.000Z"
            }
        ]);
    });
});

describe("US-011/CA-27 - SqliteGameRepository.closeQuestion(gameId, results, closedAt) closes the question of the game", () => {
    it("should set the status QUESTION_CLOSED and the last update date, and keep the creation date, the quiz, the question index and the participants", () => {
        repository.insertIfNoActiveGame(gameOf({ status: "OPEN" }));
        database.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'QUESTION_OPEN', GAM_CURRENT_QUESTION_INDEX = 4 WHERE GAM_ID = ?").run(GAME_ID);

        repository.closeQuestion(GAME_ID, [resultOf()], "2026-11-29T10:00:32.000Z");

        expect(repository.getById(GAME_ID)).toEqual(gameOf({ status: "QUESTION_CLOSED", last_updated_at: "2026-11-29T10:00:32.000Z" }));
        expect(repository.getActive()?.current_question_index).toBe(4);
    });
});

describe("US-011/CA-33 and CA-27 - SqliteGameRepository.closeQuestion(gameId, results, closedAt) writes all or nothing", () => {
    it("should leave no row and the game QUESTION_OPEN when a result cannot be stored", () => {
        repository.insertIfNoActiveGame(gameOf({ status: "OPEN" }));
        database.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'QUESTION_OPEN' WHERE GAM_ID = ?").run(GAME_ID);
        const sameParticipantTwice = [resultOf(), resultOf({ id: questionResultIdOf("019d9a00-0000-7000-8000-0000000000b2") })];

        expect(() => repository.closeQuestion(GAME_ID, sameParticipantTwice, "2026-11-29T10:00:32.000Z")).toThrow();

        expect(countOf("T_GAME_ANSWER_GAA")).toBe(0);
        expect(repository.getById(GAME_ID)).toMatchObject({ status: "QUESTION_OPEN", last_updated_at: null });
    });
    it("should leave the game QUESTION_OPEN when its rows are stored but the status cannot be written", () => {
        repository.insertIfNoActiveGame(gameOf({ status: "OPEN" }));
        database.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'QUESTION_OPEN' WHERE GAM_ID = ?").run(GAME_ID);
        database.exec("CREATE TRIGGER refuse_closing BEFORE UPDATE OF GAM_STATUS ON T_GAME_GAM WHEN NEW.GAM_STATUS = 'QUESTION_CLOSED' BEGIN SELECT RAISE(ABORT, 'refused'); END");

        expect(() => repository.closeQuestion(GAME_ID, [resultOf()], "2026-11-29T10:00:32.000Z")).toThrow("refused");

        expect(countOf("T_GAME_ANSWER_GAA")).toBe(0);
    });
});

describe("US-011/CA-30 - SqliteGameRepository.moveToQuestion(id, index, updatedAt) opens the question at that place", () => {
    it("should set the question index, the status OPEN and the last update date, and keep the creation date, the quiz and the participants", () => {
        repository.insertIfNoActiveGame(gameOf({ status: "OPEN" }));
        database.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'QUESTION_CLOSED', GAM_CURRENT_QUESTION_INDEX = 4 WHERE GAM_ID = ?").run(GAME_ID);

        repository.moveToQuestion(GAME_ID, 5, "2026-11-29T10:01:00.000Z");

        expect(repository.getById(GAME_ID)).toEqual(gameOf({ status: "OPEN", last_updated_at: "2026-11-29T10:01:00.000Z" }));
        expect(repository.getActive()?.current_question_index).toBe(5);
    });
    it("should leave another game untouched", () => {
        repository.insertIfNoActiveGame(gameOf({ id: OTHER_GAME_ID, participants: [{ order: 1, name: "Zoé" }] }));
        database.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'COMPLETED', GAM_CURRENT_QUESTION_INDEX = 9 WHERE GAM_ID = ?").run(OTHER_GAME_ID);
        repository.insertIfNoActiveGame(gameOf({ status: "QUESTION_CLOSED" }));

        repository.moveToQuestion(GAME_ID, 1, "2026-11-29T10:01:00.000Z");

        expect(repository.getById(OTHER_GAME_ID)).toEqual(gameOf({ id: OTHER_GAME_ID, status: "COMPLETED", participants: [{ order: 1, name: "Zoé" }] }));
        expect(database.prepare("SELECT GAM_CURRENT_QUESTION_INDEX FROM T_GAME_GAM WHERE GAM_ID = ?").pluck().get(OTHER_GAME_ID)).toBe(9);
    });
});

describe("US-011/CA-30 - SqliteGameRepository.moveToQuestion(id, index, updatedAt) writes the index and the status all or nothing", () => {
    it("should leave the index, the status and the date as they were when the status cannot be written", () => {
        repository.insertIfNoActiveGame(gameOf({ status: "OPEN" }));
        database.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'QUESTION_CLOSED', GAM_CURRENT_QUESTION_INDEX = 4 WHERE GAM_ID = ?").run(GAME_ID);
        database.exec("CREATE TRIGGER refuse_opening BEFORE UPDATE OF GAM_STATUS ON T_GAME_GAM WHEN NEW.GAM_STATUS = 'OPEN' BEGIN SELECT RAISE(ABORT, 'refused'); END");

        expect(() => repository.moveToQuestion(GAME_ID, 5, "2026-11-29T10:01:00.000Z")).toThrow("refused");

        expect(repository.getById(GAME_ID)).toMatchObject({ status: "QUESTION_CLOSED", last_updated_at: null });
        expect(repository.getActive()?.current_question_index).toBe(4);
    });
    it("should leave the status and the date as they were when the index cannot be written", () => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", "QUESTION_CLOSED");
        database.exec("CREATE TRIGGER refuse_index BEFORE UPDATE OF GAM_CURRENT_QUESTION_INDEX ON T_GAME_GAM BEGIN SELECT RAISE(ABORT, 'refused'); END");

        expect(() => repository.moveToQuestion(GAME_ID, 1, WRITTEN_AT)).toThrow("refused");

        expect(rowOf(GAME_ID)).toEqual({ GAM_STATUS: "QUESTION_CLOSED", GAM_CURRENT_QUESTION_INDEX: 0, GAM_LAST_UPDATED_AT: null });
    });
});

describe("US-011/CA-24 and CA-33 - SqliteGameRepository.participantScores(gameId) totals the points each participant has earned", () => {
    it("should list every participant of the game by order with 0 before any question is saved", () => {
        repository.insertIfNoActiveGame(gameOf());

        expect(repository.participantScores(GAME_ID)).toEqual([
            { order: 1, name: "Alice", buzzer_sub: null, score: 0, total_time_ms: 0 },
            { order: 2, name: "Bob", buzzer_sub: null, score: 0, total_time_ms: 0 },
            { order: 3, name: "Charlie", buzzer_sub: null, score: 0, total_time_ms: 0 }
        ]);
    });
    it("should add up the points earned on every question saved, keeping a participant without points at 0", () => {
        repository.insertIfNoActiveGame(gameOf({ status: "OPEN" }));
        closeOpenQuestion(GAME_ID, [
            resultOf({ id: questionResultIdOf("id-1"), points_earned: 10 }), resultOf({ id: questionResultIdOf("id-2"), participant_order: participantOrderOf(2), points_earned: 0, answer: letter("B") }),
            resultOf({ id: questionResultIdOf("id-3"), participant_order: participantOrderOf(3), points_earned: 0, answer: NO_ANSWER })
        ], "2026-11-29T10:00:32.000Z");
        closeOpenQuestion(GAME_ID, [
            resultOf({ id: questionResultIdOf("id-4"), question_id: OTHER_QUESTION_ID, points_earned: 15 }), resultOf({ id: questionResultIdOf("id-5"), question_id: OTHER_QUESTION_ID, participant_order: participantOrderOf(2), points_earned: 15 }),
            resultOf({ id: questionResultIdOf("id-6"), question_id: OTHER_QUESTION_ID, participant_order: participantOrderOf(3), points_earned: 0, answer: NO_ANSWER })
        ], "2026-11-29T10:01:32.000Z");

        expect(repository.participantScores(GAME_ID)).toEqual([
            expect.objectContaining({ order: 1, score: 25 }), expect.objectContaining({ order: 2, score: 15 }), expect.objectContaining({ order: 3, score: 0 })
        ]);
    });
    it("should add up the time of the answers saved for each participant, the time of a participant who gave no answer included, and give the buzzer assigned at the start", () => {
        repository.insertIfNoActiveGame(gameOf());
        repository.start(GAME_ID, "2026-11-28T10:05:00.000Z", [{ order: 1, sub: buzzerSubOf("sub-A") }, { order: 3, sub: buzzerSubOf("sub-C") }]);
        closeOpenQuestion(GAME_ID, [
            resultOf({ id: questionResultIdOf("id-1"), time_ms: 3100 }), resultOf({ id: questionResultIdOf("id-2"), participant_order: participantOrderOf(2), time_ms: 5200 }),
            resultOf({ id: questionResultIdOf("id-3"), participant_order: participantOrderOf(3), answer: NO_ANSWER, time_ms: 30000, points_earned: 0 })
        ], "2026-11-29T10:00:32.000Z");
        closeOpenQuestion(GAME_ID, [
            resultOf({ id: questionResultIdOf("id-4"), question_id: OTHER_QUESTION_ID, time_ms: 1000 }), resultOf({ id: questionResultIdOf("id-5"), question_id: OTHER_QUESTION_ID, participant_order: participantOrderOf(2), time_ms: 2000 }),
            resultOf({ id: questionResultIdOf("id-6"), question_id: OTHER_QUESTION_ID, participant_order: participantOrderOf(3), time_ms: 500 })
        ], "2026-11-29T10:01:32.000Z");

        expect(repository.participantScores(GAME_ID)).toEqual([
            expect.objectContaining({ order: 1, name: "Alice", buzzer_sub: "sub-A", total_time_ms: 4100 }),
            expect.objectContaining({ order: 2, name: "Bob", buzzer_sub: null, total_time_ms: 7200 }),
            expect.objectContaining({ order: 3, name: "Charlie", buzzer_sub: "sub-C", total_time_ms: 30500 })
        ]);
    });
    it("should count the points of the game asked for only", () => {
        repository.insertIfNoActiveGame(gameOf({ id: OTHER_GAME_ID, participants: [{ order: 1, name: "Zoé" }] }));
        closeOpenQuestion(OTHER_GAME_ID, [resultOf({ id: questionResultIdOf("id-other"), points_earned: 50 })], "2026-11-29T09:00:32.000Z");
        database.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'COMPLETED' WHERE GAM_ID = ?").run(OTHER_GAME_ID);
        repository.insertIfNoActiveGame(gameOf());

        expect(repository.participantScores(GAME_ID)).toEqual([
            expect.objectContaining({ order: 1, score: 0 }), expect.objectContaining({ order: 2, score: 0 }), expect.objectContaining({ order: 3, score: 0 })
        ]);
    });
    it("should list the participants by order, whatever the order they were written in", () => {
        repository.insertIfNoActiveGame(gameOf({ participants: [{ order: 3, name: "Charlie" }, { order: 1, name: "Alice" }, { order: 2, name: "Bob" }] }));

        expect(repository.participantScores(GAME_ID).map(score => score.order)).toEqual([1, 2, 3]);
    });
});

describe("US-019/CA-34 and CA-35 - SqliteGameRepository.savedResultOf(gameId, questionId, participantOrder) reads what a participant is credited with for a question", () => {
    beforeEach(() => {
        repository.insertIfNoActiveGame(gameOf({ id: OTHER_GAME_ID, participants: [{ order: 1, name: "Zoé" }] }));
        closeOpenQuestion(OTHER_GAME_ID, [resultOf({ id: questionResultIdOf("id-other"), answer: letter("D"), points_earned: 50 })], "2026-11-29T09:00:32.000Z");
        database.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'COMPLETED' WHERE GAM_ID = ?").run(OTHER_GAME_ID);
        repository.insertIfNoActiveGame(gameOf({ status: "OPEN" }));
        closeOpenQuestion(GAME_ID, [
            resultOf({ id: questionResultIdOf("id-1"), answer: letter("B"), points_earned: 0 }), resultOf({ id: questionResultIdOf("id-2"), participant_order: participantOrderOf(2), answer: NO_ANSWER, points_earned: 0 }),
            resultOf({ id: questionResultIdOf("id-3"), participant_order: participantOrderOf(3), answer: letter("A"), points_earned: 10 })
        ], "2026-11-29T10:00:32.000Z");
        closeOpenQuestion(GAME_ID, [resultOf({ id: questionResultIdOf("id-4"), question_id: OTHER_QUESTION_ID, answer: SPEED_WIN, points_earned: 20 })], "2026-11-29T10:01:32.000Z");
    });

    it("should be the answer saved and the points earned by that participant on that question of that game", () => {
        expect(repository.savedResultOf(GAME_ID, QUESTION_ID, participantOrderOf(1))).toEqual({ answer: letter("B"), points_earned: 0 });
        expect(repository.savedResultOf(GAME_ID, QUESTION_ID, participantOrderOf(2))).toEqual({ answer: NO_ANSWER, points_earned: 0 });
        expect(repository.savedResultOf(GAME_ID, QUESTION_ID, participantOrderOf(3))).toEqual({ answer: letter("A"), points_earned: 10 });
        expect(repository.savedResultOf(GAME_ID, OTHER_QUESTION_ID, participantOrderOf(1))).toEqual({ answer: SPEED_WIN, points_earned: 20 });
        expect(repository.savedResultOf(OTHER_GAME_ID, QUESTION_ID, participantOrderOf(1))).toEqual({ answer: letter("D"), points_earned: 50 });
    });

    it("should be no answer and no point when nothing is saved for that participant on that question, as for a SPEED question it did not win", () => {
        expect(repository.savedResultOf(GAME_ID, OTHER_QUESTION_ID, participantOrderOf(2))).toEqual({ answer: NO_ANSWER, points_earned: 0 });
    });

    it.each(["E", "a", "speed_win", ""])("should refuse to read %j, an answer that the hub never saves (neither a letter A to D, nor SPEED_WIN, nor NULL; decision #236)", (column) => {
        database.prepare(`INSERT INTO T_GAME_ANSWER_GAA (GAA_ID, GAA_GAME_ID, GAA_QUESTION_ID, GAA_PARTICIPANT_ORDER, GAA_ANSWER, GAA_TIME_MS, GAA_CREATED_AT)
            VALUES ('id-unreadable', ?, ?, 2, ?, 1000, '2026-11-29T10:01:32.000Z')`).run(GAME_ID, OTHER_QUESTION_ID, column);

        expect(() => repository.savedResultOf(GAME_ID, OTHER_QUESTION_ID, participantOrderOf(2))).toThrow(`Unreadable answer saved: ${JSON.stringify(column)}`);
    });
});

describe("US-010/CA-47 and CA-48 - SqliteGameRepository.delete(id) removes the game with its participants and its answers", () => {
    it("should remove the game, each of its participants and each answer saved for it, and answer true", () => {
        repository.insertIfNoActiveGame(gameOf({ status: "OPEN" }));
        closeOpenQuestion(GAME_ID, [resultOf(), resultOf({ id: questionResultIdOf("019d9a00-0000-7000-8000-0000000000b2"), participant_order: participantOrderOf(2) })], "2026-11-29T10:00:32.000Z");

        const deleted = repository.delete(GAME_ID);

        expect(deleted).toBe(true);
        expect(countOf("T_GAME_GAM")).toBe(0);
        expect(countOf("T_GAME_PARTICIPANT_GPA")).toBe(0);
        expect(countOf("T_GAME_ANSWER_GAA")).toBe(0);
    });
});

describe("US-010/CA-47 and CA-49 - SqliteGameRepository.delete(id) removes the game of the id and no other", () => {
    it("should answer false and keep every game when no game has that id", () => {
        repository.insertIfNoActiveGame(gameOf());

        const deleted = repository.delete(OTHER_GAME_ID);

        expect(deleted).toBe(false);
        expect(countOf("T_GAME_GAM")).toBe(1);
        expect(countOf("T_GAME_PARTICIPANT_GPA")).toBe(3);
    });
    it.each([...ACTIVE_STATUSES, ...FINAL_STATUSES])("should remove a game whose status is %s, and keep the participants and the answers of another game", (status) => {
        repository.insertIfNoActiveGame(gameOf({ id: OTHER_GAME_ID, participants: [{ order: 1, name: "Zoé" }] }));
        closeOpenQuestion(OTHER_GAME_ID, [resultOf({ id: questionResultIdOf("019d9a00-0000-7000-8000-0000000000c1") })], "2026-11-29T09:00:32.000Z");
        database.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'COMPLETED' WHERE GAM_ID = ?").run(OTHER_GAME_ID);
        insertRowWithStatus(GAME_ID, status);

        const deleted = repository.delete(GAME_ID);

        expect(deleted).toBe(true);
        expect(database.prepare("SELECT GAM_ID FROM T_GAME_GAM").pluck().all()).toEqual([OTHER_GAME_ID]);
        expect(countOf("T_GAME_PARTICIPANT_GPA")).toBe(1);
        expect(countOf("T_GAME_ANSWER_GAA")).toBe(1);
    });
});

describe("US-008/CA-39 - SqliteGameRepository.hasGameOf(quizId) tells whether a game holds the quiz", () => {
    it("should answer false when no game is stored", () => {
        expect(repository.hasGameOf(QUIZ_ID)).toBe(false);
    });
    it.each([...ACTIVE_STATUSES, ...FINAL_STATUSES])("should answer true for the quiz of a %s game, and false for another quiz", (status) => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", status);

        expect([QUIZ_ID, OTHER_QUIZ_ID].map(id => repository.hasGameOf(id))).toEqual([true, false]);
    });
});

describe("US-010/CA-52 - SqliteGameRepository.hasActiveGameOf(quizId) tells whether the active game carries the quiz", () => {
    it("should answer false when no game is stored", () => {
        expect(repository.hasActiveGameOf(QUIZ_ID)).toBe(false);
    });
    it.each(ACTIVE_STATUSES)("should answer true for a quiz whose game is %s", (status) => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", status);

        expect(repository.hasActiveGameOf(QUIZ_ID)).toBe(true);
    });
    it.each(FINAL_STATUSES)("should answer false for a quiz whose only game is %s", (status) => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", status);

        expect(repository.hasActiveGameOf(QUIZ_ID)).toBe(false);
    });
    it("should answer false for a quiz that is not the one of the active game", () => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", "OPEN", [], OTHER_QUIZ_ID);
        insertGame(OTHER_GAME_ID, "2026-11-28T09:00:00.000Z", "COMPLETED");

        expect(repository.hasActiveGameOf(QUIZ_ID)).toBe(false);
    });
});

describe("US-005/CA-43a - SqliteGameRepository.isInActiveGame(questionId) tells whether the quiz of the active game holds the question", () => {
    beforeEach(() => {
        const link = database.prepare("INSERT INTO T_QUIZ_QUESTION_QQN (QQN_QUIZ_ID, QQN_QUESTION_ID, QQN_ORDER) VALUES (?, ?, 0)");
        link.run(QUIZ_ID, QUESTION_ID);
        link.run(OTHER_QUIZ_ID, OTHER_QUESTION_ID);
    });

    it.each(ACTIVE_STATUSES)("should answer true for a question of the quiz whose game is %s", (status) => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", status);

        expect(repository.isInActiveGame(QUESTION_ID)).toBe(true);
    });
    it.each(FINAL_STATUSES)("should answer false for a question of a quiz whose only game is %s", (status) => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", status);

        expect(repository.isInActiveGame(QUESTION_ID)).toBe(false);
    });
    it("should answer false for a question that the quiz of the active game does not hold", () => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", "OPEN");

        expect(repository.isInActiveGame(OTHER_QUESTION_ID)).toBe(false);
    });
    it("should answer false for a question of a finished quiz while the active game carries another quiz", () => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", "COMPLETED");
        insertGame(OTHER_GAME_ID, "2026-11-28T11:00:00.000Z", "OPEN", [], OTHER_QUIZ_ID);

        expect(repository.isInActiveGame(QUESTION_ID)).toBe(false);
    });
});

describe("US-005/CA-44a - SqliteGameRepository.hasAnswerFor(questionId) tells whether answers are recorded for a question", () => {
    beforeEach(() => {
        repository.insertIfNoActiveGame(gameOf({ status: "OPEN" }));
        closeOpenQuestion(GAME_ID, [resultOf()], "2026-11-29T10:00:32.000Z");
    });

    it("should answer true for a question that has a recorded answer", () => {
        expect(repository.hasAnswerFor(QUESTION_ID)).toBe(true);
    });

    it("should answer false for a question that has none, even when another question has one", () => {
        expect(repository.hasAnswerFor(OTHER_QUESTION_ID)).toBe(false);
    });

    it("should answer false once the game that holds the answers is deleted", () => {
        repository.delete(GAME_ID);

        expect(repository.hasAnswerFor(QUESTION_ID)).toBe(false);
    });
});

describe("US-010/CA-15 and CA-16 - SqliteGameRepository.count() counts the games", () => {
    it("should answer 0 when no game is stored", () => {
        expect(repository.count()).toBe(0);
    });
    it.each([...ACTIVE_STATUSES, ...FINAL_STATUSES])("should count a game whose status is %s", (status) => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", status);
        insertGame(OTHER_GAME_ID, "2026-11-28T11:00:00.000Z", "COMPLETED");

        expect(repository.count()).toBe(2);
    });
});

describe("US-010/CA-17 and CA-18 - SqliteGameRepository.getAll(page, limit) lists the games, the most recent first", () => {
    it("should answer an empty list when no game is stored", () => {
        expect(repository.getAll(1, 20)).toEqual([]);
    });
    it("should list each game with its six fields and its participants by order, from the latest creation date to the oldest", () => {
        insertGame(GAME_ID, "2026-11-28T09:00:00.000Z", "COMPLETED", ["Alice"]);
        insertGame(OTHER_GAME_ID, "2026-11-28T11:00:00.000Z", "PENDING", ["Zoé", "Bob"]);
        database.prepare("UPDATE T_GAME_GAM SET GAM_LAST_UPDATED_AT = ? WHERE GAM_ID = ?").run("2026-11-28T09:30:00.000Z", GAME_ID);

        expect(repository.getAll(1, 20)).toEqual([
            { id: OTHER_GAME_ID, quiz_id: QUIZ_ID, status: "PENDING", created_at: "2026-11-28T11:00:00.000Z", last_updated_at: null, participants: [{ order: 1, name: "Zoé" }, { order: 2, name: "Bob" }] },
            { id: GAME_ID, quiz_id: QUIZ_ID, status: "COMPLETED", created_at: "2026-11-28T09:00:00.000Z", last_updated_at: "2026-11-28T09:30:00.000Z", participants: [{ order: 1, name: "Alice" }] }
        ]);
    });
});

describe("US-010/CA-18a - SqliteGameRepository.getAll(page, limit) cuts the list into pages", () => {
    const IDS = [1, 2, 3, 4, 5].map(rank => `019d9a00-0000-7000-8000-00000000010${rank}`);

    beforeEach(() => {
        // Created in the order of the ids: the list reads them from the last to the first.
        IDS.forEach((id, index) => insertGame(id, `2026-11-28T1${index}:00:00.000Z`));
    });

    it.each([
        [1, 2, [IDS[4], IDS[3]]],
        [2, 2, [IDS[2], IDS[1]]],
        [3, 2, [IDS[0]]],
        [1, 5, [IDS[4], IDS[3], IDS[2], IDS[1], IDS[0]]],
        [4, 2, []]
    ])("should answer the games of page %i with a limit of %i", (page, limit, expected) => {
        expect(repository.getAll(page, limit).map(game => game.id)).toEqual(expected);
    });
});

describe("US-010/CA-17 - SqliteGameRepository.getAll(page, limit) orders the games created at the same instant", () => {
    it("should list the games of the same creation date by id, from the greatest to the smallest, and keep that order from one page to the next", () => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z");
        insertGame(OTHER_GAME_ID, "2026-11-28T10:00:00.000Z");

        expect(repository.getAll(1, 1).map(game => game.id)).toEqual([OTHER_GAME_ID]);
        expect(repository.getAll(2, 1).map(game => game.id)).toEqual([GAME_ID]);
    });
});

describe("US-019/CA-15 - SqliteGameRepository.getLast() reads the game created last, whatever its status", () => {
    it("should read no game when there is none", () => {
        expect(repository.getLast()).toBeUndefined();
    });

    it("should read the id, the quiz, the status and the current question index of a game that is over", () => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", "COMPLETED");
        database.prepare("UPDATE T_GAME_GAM SET GAM_CURRENT_QUESTION_INDEX = 3 WHERE GAM_ID = ?").run(GAME_ID);

        expect(repository.getLast()).toEqual({ id: GAME_ID, quiz_id: QUIZ_ID, status: "COMPLETED", current_question_index: 3 });
    });

    it("should read the game created last, whatever the order the games were written in and their ids", () => {
        insertGame("019d9a00-0000-7000-8000-000000000002", "2026-11-28T10:00:00.000Z", "IN_ERROR");
        insertGame("019d9a00-0000-7000-8000-000000000001", "2026-11-28T11:00:00.000Z", "COMPLETED");
        insertGame("019d9a00-0000-7000-8000-000000000003", "2026-11-28T09:00:00.000Z", "COMPLETED");

        expect(repository.getLast()?.id).toBe("019d9a00-0000-7000-8000-000000000001");
    });

    it("should read the game with the greater id when two were created at the same instant, whatever the order they were written in", () => {
        insertGame("019d9a00-0000-7000-8000-000000000001", "2026-11-28T10:00:00.000Z");
        insertGame("019d9a00-0000-7000-8000-000000000003", "2026-11-28T10:00:00.000Z");
        insertGame("019d9a00-0000-7000-8000-000000000002", "2026-11-28T10:00:00.000Z");

        expect(repository.getLast()?.id).toBe("019d9a00-0000-7000-8000-000000000003");
    });

    it("should read a game that is not over when it was created last", () => {
        insertGame(GAME_ID, "2026-11-28T09:00:00.000Z", "COMPLETED");
        insertGame(OTHER_GAME_ID, "2026-11-28T10:00:00.000Z", "PENDING");

        expect(repository.getLast()).toMatchObject({ id: OTHER_GAME_ID, status: "PENDING" });
    });
});

describe("US-013/CA-5 and CA-6 - SqliteGameRepository.answersOf(gameId) reads the answers saved in the game", () => {
    it("should answer every answer of the game by participant order, with its question, answer, time, points and cumulative score", () => {
        repository.insertIfNoActiveGame(gameOf({ status: "OPEN" }));
        closeOpenQuestion(GAME_ID, [
            resultOf({ id: questionResultIdOf("019d9a00-0000-7000-8000-0000000000b2"), participant_order: participantOrderOf(2), answer: NO_ANSWER, time_ms: 30000, points_earned: 0, cumulative_score: 0 }),
            resultOf(),
            resultOf({ id: questionResultIdOf("019d9a00-0000-7000-8000-0000000000b3"), question_id: OTHER_QUESTION_ID, participant_order: participantOrderOf(3), answer: SPEED_WIN, time_ms: 4100, points_earned: 20, cumulative_score: 20 })
        ], "2026-11-29T10:00:32.000Z");

        expect(repository.answersOf(GAME_ID)).toEqual([
            { question_id: QUESTION_ID, participant_order: 1, answer: letter("A"), time_ms: 3100, points_earned: 10, cumulative_score: 10 },
            { question_id: QUESTION_ID, participant_order: 2, answer: NO_ANSWER, time_ms: 30000, points_earned: 0, cumulative_score: 0 },
            { question_id: OTHER_QUESTION_ID, participant_order: 3, answer: SPEED_WIN, time_ms: 4100, points_earned: 20, cumulative_score: 20 }
        ]);
    });

    it("should answer nothing for a game with no answer saved, and never the answers of another game", () => {
        repository.insertIfNoActiveGame(gameOf({ status: "OPEN" }));
        closeOpenQuestion(GAME_ID, [resultOf()], "2026-11-29T10:00:32.000Z");

        expect(repository.answersOf(OTHER_GAME_ID)).toEqual([]);
    });
});

describe("US-013/CA-18 - SqliteGameRepository.currentQuestionIndexOf(gameId) reads where the game stopped", () => {
    it("should answer the index of the game asked for, once IN_ERROR, and not the one of another game", () => {
        insertRowWithStatus(OTHER_GAME_ID, "COMPLETED");
        insertRowWithStatus(GAME_ID, "IN_ERROR");
        setIndex(OTHER_GAME_ID, 7);
        setIndex(GAME_ID, 4);

        expect(repository.currentQuestionIndexOf(GAME_ID)).toBe(4);
    });
});

// A saved answer written for the participant of the question, without going through the repository under test.
function insertAnswer(gameId: string, questionId: string, participantOrder: number): void {
    database.prepare(`INSERT INTO T_GAME_ANSWER_GAA (GAA_ID, GAA_GAME_ID, GAA_QUESTION_ID, GAA_PARTICIPANT_ORDER, GAA_TIME_MS, GAA_CREATED_AT)
        VALUES (?, ?, ?, ?, 1000, '2026-11-28T10:05:00.000Z')`).run(`${gameId}-${questionId}-${participantOrder}`, gameId, questionId, participantOrder);
}

function rowOf(gameId: string): unknown {
    return database.prepare("SELECT GAM_STATUS, GAM_CURRENT_QUESTION_INDEX, GAM_LAST_UPDATED_AT FROM T_GAME_GAM WHERE GAM_ID = ?").get(gameId);
}

describe("US-019/CA-1 and CA-2 - SqliteGameRepository.getInterrupted() finds the game left in a question status", () => {
    it.each(["QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED", "QUESTION_CLOSED"])("should find the game left in %s, with its status", (status) => {
        insertRowWithStatus(GAME_ID, status);

        expect(repository.getInterrupted()).toEqual({ id: GAME_ID, status, quiz_id: QUIZ_ID, current_question_index: 0 });
    });
    it("should find the game with its quiz and its current question index (#276)", () => {
        insertRowWithStatus(GAME_ID, "QUESTION_CLOSED");
        setIndex(GAME_ID, 4);

        expect(repository.getInterrupted()).toEqual(expect.objectContaining({ quiz_id: QUIZ_ID, current_question_index: 4 }));
    });
    it.each(["PENDING", "OPEN", "COMPLETED", "IN_ERROR"])("should find nothing when the only game is %s (CA-5, CA-6, CA-7)", (status) => {
        insertRowWithStatus(GAME_ID, status);

        expect(repository.getInterrupted()).toBeUndefined();
    });
    it("should find nothing when the hub has no game", () => {
        expect(repository.getInterrupted()).toBeUndefined();
    });
});

function setIndex(gameId: string, index: number): void {
    database.prepare("UPDATE T_GAME_GAM SET GAM_CURRENT_QUESTION_INDEX = ? WHERE GAM_ID = ?").run(index, gameId);
}

describe("US-019/CA-2 to CA-4 - SqliteGameRepository.reopen(id, updatedAt) reopens the game at its current question, or at the next one when it was closed", () => {
    it.each(["QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED"])("should reopen the game left in %s at its current index, the question being played again, and answer that index", (status) => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", status, ["Alice", "Bob"]);
        setIndex(GAME_ID, 1);
        insertAnswer(GAME_ID, QUESTION_ID, 1);
        insertAnswer(GAME_ID, QUESTION_ID, 2);

        const index = repository.reopen(GAME_ID, "2026-11-28T11:00:00.000Z");

        expect([index, rowOf(GAME_ID)]).toEqual([1, { GAM_STATUS: "OPEN", GAM_CURRENT_QUESTION_INDEX: 1, GAM_LAST_UPDATED_AT: "2026-11-28T11:00:00.000Z" }]);
    });
    it("should reopen the game left in QUESTION_CLOSED at the question after the current one, whether or not it saved answers", () => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", "QUESTION_CLOSED", ["Alice"]);
        setIndex(GAME_ID, 2);
        insertAnswer(GAME_ID, QUESTION_ID, 1);

        expect([repository.reopen(GAME_ID, "2026-11-28T11:00:00.000Z"), rowOf(GAME_ID)]).toEqual([3, expect.objectContaining({ GAM_STATUS: "OPEN", GAM_CURRENT_QUESTION_INDEX: 3 })]);
    });
    it("should not replay a SPEED question that nobody won and that saved no answer, left in QUESTION_CLOSED (#276)", () => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", "QUESTION_CLOSED", ["Alice"]);

        expect(repository.reopen(GAME_ID, "2026-11-28T11:00:00.000Z")).toBe(1);
    });
    it("should not replay a question that nobody won and that saved no answer, when a later question is interrupted (#276)", () => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", "QUESTION_OPEN", ["Alice"]);
        setIndex(GAME_ID, 3);
        insertAnswer(GAME_ID, QUESTION_ID, 1);

        expect(repository.reopen(GAME_ID, "2026-11-28T11:00:00.000Z")).toBe(3);
    });
    it("should reopen the game at 0 when the first question is interrupted (CA-4)", () => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", "QUESTION_TITLE", ["Alice"]);

        expect([repository.reopen(GAME_ID, "2026-11-28T11:00:00.000Z"), rowOf(GAME_ID)]).toEqual([0, expect.objectContaining({ GAM_STATUS: "OPEN", GAM_CURRENT_QUESTION_INDEX: 0 })]);
    });
    it("should leave the other games as they are", () => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", "QUESTION_OPEN", ["Alice"]);
        insertGame(OTHER_GAME_ID, "2026-11-28T09:00:00.000Z", "COMPLETED", ["Alice"]);

        repository.reopen(GAME_ID, "2026-11-28T11:00:00.000Z");

        expect(rowOf(OTHER_GAME_ID)).toEqual({ GAM_STATUS: "COMPLETED", GAM_CURRENT_QUESTION_INDEX: 0, GAM_LAST_UPDATED_AT: null });
    });
});

describe("US-019/CA-9 - SqliteGameRepository.reopen(id, updatedAt) writes all or nothing", () => {
    it("should leave the game in its status and at its index when the write fails, and let the error out", () => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", "QUESTION_OPEN", ["Alice"]);
        database.prepare("CREATE TRIGGER REFUSE_REOPEN BEFORE UPDATE ON T_GAME_GAM BEGIN SELECT RAISE(ABORT, 'disk full'); END").run();

        expect(() => repository.reopen(GAME_ID, "2026-11-28T11:00:00.000Z")).toThrow("disk full");
        expect(rowOf(GAME_ID)).toEqual({ GAM_STATUS: "QUESTION_OPEN", GAM_CURRENT_QUESTION_INDEX: 0, GAM_LAST_UPDATED_AT: null });
    });
});

// Every write of the status of a game, with the statuses that the machine lets it leave (US-010 CA-25 to CA-29, US-011 CA-1 and CA-36, US-012 CA-1, US-019 CA-2).
const STATUS_WRITES: Array<{ write: string, target: string, from: string[], call: (id: GameId) => void }> = [
    { write: "start", target: "OPEN", from: ["PENDING"], call: id => repository.start(id, WRITTEN_AT, [{ order: 1, sub: buzzerSubOf("sub-A") }]) },
    { write: "transition", target: "QUESTION_TITLE", from: ["OPEN"], call: id => repository.transition(id, "QUESTION_TITLE", WRITTEN_AT) },
    { write: "transition", target: "QUESTION_OPEN", from: ["OPEN", "QUESTION_TITLE", "QUESTION_BUZZED"], call: id => repository.transition(id, "QUESTION_OPEN", WRITTEN_AT) },
    { write: "transition", target: "QUESTION_BUZZED", from: ["QUESTION_OPEN"], call: id => repository.transition(id, "QUESTION_BUZZED", WRITTEN_AT) },
    { write: "closeQuestion", target: "QUESTION_CLOSED", from: ["QUESTION_OPEN", "QUESTION_BUZZED"], call: id => repository.closeQuestion(id, [resultOf()], WRITTEN_AT) },
    { write: "moveToQuestion", target: "OPEN", from: ["QUESTION_CLOSED"], call: id => repository.moveToQuestion(id, 5, WRITTEN_AT) },
    { write: "reopen", target: "OPEN", from: ["QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED", "QUESTION_CLOSED"], call: id => { repository.reopen(id, WRITTEN_AT); } },
    { write: "transition", target: "COMPLETED", from: ["OPEN", "QUESTION_CLOSED"], call: id => repository.transition(id, "COMPLETED", WRITTEN_AT) },
    { write: "transition", target: "IN_ERROR", from: ACTIVE_STATUSES, call: id => repository.transition(id, "IN_ERROR", WRITTEN_AT) }
];

function everyRow(): unknown {
    return ["T_GAME_GAM", "T_GAME_PARTICIPANT_GPA", "T_GAME_ANSWER_GAA"].map(table => database.prepare(`SELECT * FROM ${table}`).all());
}

describe.each(STATUS_WRITES)("US-011/CA-3 and US-012/CA-3 - SqliteGameRepository.$write to $target makes the transitions of the machine only", ({ target, from, call }) => {
    it.each(from)("should write the status of a game that is %s", (status) => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", status, ["Alice"]);

        call(GAME_ID);

        expect(rowOf(GAME_ID)).toMatchObject({ GAM_STATUS: target, GAM_LAST_UPDATED_AT: WRITTEN_AT });
    });
    it.each([...ACTIVE_STATUSES, ...FINAL_STATUSES].filter(status => !from.includes(status)))("should refuse a game that is %s and write nothing", (status) => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", status, ["Alice"]);
        const before = everyRow();

        expect(() => call(GAME_ID)).toThrow(new InvalidTransitionError(status, target));

        expect(everyRow()).toEqual(before);
    });
});

describe("US-011/CA-3 - SqliteGameRepository refuses to change the status of a game that is not stored", () => {
    it.each(STATUS_WRITES.filter(({ write }) => write !== "reopen"))("should refuse $write to $target and leave the other game as it is", ({ from, call }) => {
        insertGame(OTHER_GAME_ID, "2026-11-28T10:00:00.000Z", from[0], ["Alice"]);
        const before = everyRow();

        expect(() => call(GAME_ID)).toThrow(NotFoundError);

        expect(everyRow()).toEqual(before);
    });
});

describe("US-011/CA-3 and CA-27 - SqliteGameRepository.closeQuestion(gameId, results, closedAt) closes a question once", () => {
    it("should refuse the second closing as a transition, and not as an answer saved twice, and keep the answers of the first", () => {
        insertGame(GAME_ID, "2026-11-28T10:00:00.000Z", "QUESTION_OPEN", ["Alice"]);
        repository.closeQuestion(GAME_ID, [resultOf()], WRITTEN_AT);
        const before = everyRow();

        expect(() => repository.closeQuestion(GAME_ID, [resultOf()], "2026-11-28T11:00:01.000Z")).toThrow(new InvalidTransitionError("QUESTION_CLOSED", "QUESTION_CLOSED"));

        expect(everyRow()).toEqual(before);
    });
});
