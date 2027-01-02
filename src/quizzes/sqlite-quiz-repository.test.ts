import { beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { SqliteQuizRepository } from "./sqlite-quiz-repository";
import { Quiz } from "./quiz.interface";
import { QuizId, quizIdOf } from "./quiz-id";
import { SqliteThemeRepository } from "../themes/sqlite-theme-repository";
import { SqliteQuestionRepository } from "../questions/sqlite-question-repository";
import { QuestionId, questionIdOf } from "../questions/question-id";

const THEME_ID = "019d6c17-1c08-7161-9358-fe4a116fa388";
const QUIZ_ID = quizIdOf("019d6c17-1c08-7161-9358-fe4a116fa399");
const ANOTHER_QUIZ_ID = quizIdOf("019d6c17-1c08-7161-9358-fe4a116fa3cc");
const QUESTION_IDS = Array.from({ length: 10 }, (_, index) => questionIdOf(`019d6c17-1c08-7161-9358-fe4a116fb3${String(index).padStart(2, "0")}`));

const NO_QUESTION = { MCQ: 0, SPEED: 0 };

let database: Database.Database;
let repository: SqliteQuizRepository;

function quizOf(overrides: Partial<Quiz> = {}): Quiz {
    return {
        id: QUIZ_ID,
        name: "Culture générale",
        question_ids: QUESTION_IDS,
        created_at: "2026-11-28T10:00:00.000Z",
        last_updated_at: null,
        ...overrides
    };
}

beforeEach(() => {
    database = new Database(":memory:");
    new SqliteThemeRepository(database).insert({ id: THEME_ID, name: "Géographie", created_at: "2026-11-28T09:00:00.000Z", last_updated_at: null });
    const questionRepository = new SqliteQuestionRepository(database);
    QUESTION_IDS.forEach((id, index) => questionRepository.insert({
        id, type: "SPEED", theme_id: THEME_ID, title: `Question numéro ${index}`, correct_answer: "Réponse", level: 1, time_limit: 30, points: 10,
        image_path: null, audio_path: null, created_at: "2026-11-28T09:30:00.000Z", last_updated_at: null
    }));
    repository = new SqliteQuizRepository(database);
});

describe("US-008/schema - SqliteQuizRepository creates its two tables", () => {
    it("should create T_QUIZ_QUZ and T_QUIZ_QUESTION_QQN", () => {
        const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'T_QUIZ%' ORDER BY name").pluck().all();
        expect(tables).toEqual(["T_QUIZ_QUESTION_QQN", "T_QUIZ_QUZ"]);
    });
});

describe("US-008/CA-1 and CA-11 - SqliteQuizRepository.insert(quiz)", () => {
    it("should store the id, the name, the creation date and a null last update date of the quiz", () => {
        repository.insert(quizOf());

        const rows = database.prepare("SELECT QUZ_ID, QUZ_NAME, QUZ_CREATED_AT, QUZ_LAST_UPDATED_AT FROM T_QUIZ_QUZ").all();
        expect(rows).toEqual([{ QUZ_ID: QUIZ_ID, QUZ_NAME: "Culture générale", QUZ_CREATED_AT: "2026-11-28T10:00:00.000Z", QUZ_LAST_UPDATED_AT: null }]);
    });
});

describe("US-008/CA-9 - SqliteQuizRepository.insert(quiz) keeps the order of the questions", () => {
    it("should store the questions of the quiz under the quiz, in the order of the array and not in the order of their ids", () => {
        const reversed = [...QUESTION_IDS].reverse();

        repository.insert(quizOf({ question_ids: reversed }));

        const links = database.prepare("SELECT QQN_QUIZ_ID, QQN_QUESTION_ID FROM T_QUIZ_QUESTION_QQN ORDER BY QQN_ORDER").all();
        expect(links).toEqual(reversed.map(id => ({ QQN_QUIZ_ID: QUIZ_ID, QQN_QUESTION_ID: id })));
    });
});

describe("US-008/CA-1 - SqliteQuizRepository.insert(quiz) writes all or nothing", () => {
    it("should leave neither the quiz nor any link when one question cannot be linked", () => {
        const unknownQuestionId = questionIdOf("019d6c17-1c08-7161-9358-fe4a116fb999");

        expect(() => repository.insert(quizOf({ question_ids: [...QUESTION_IDS.slice(0, 9), unknownQuestionId] }))).toThrow();

        expect(database.prepare("SELECT COUNT(*) FROM T_QUIZ_QUZ").pluck().get()).toBe(0);
        expect(database.prepare("SELECT COUNT(*) FROM T_QUIZ_QUESTION_QQN").pluck().get()).toBe(0);
    });
});

describe("US-008/CA-4 - SqliteQuizRepository.isNameTaken(name)", () => {
    it("should say that no name is taken when there is no quiz", () => {
        expect(repository.isNameTaken("Culture générale", ANOTHER_QUIZ_ID)).toBe(false);
    });
    it("should say that the name of a stored quiz is taken", () => {
        repository.insert(quizOf());

        expect(repository.isNameTaken("Culture générale", ANOTHER_QUIZ_ID)).toBe(true);
    });
    it("should say that the name of a stored quiz is taken whatever the case of its ASCII letters", () => {
        repository.insert(quizOf());

        expect(repository.isNameTaken("CULTURE générale", ANOTHER_QUIZ_ID)).toBe(true);
    });
    it("should say that another name is not taken", () => {
        repository.insert(quizOf());

        expect(repository.isNameTaken("Culture générale bis", ANOTHER_QUIZ_ID)).toBe(false);
    });
    it("should say that the name of a stored quiz is not taken by another quiz when the quiz asked about is that one, whatever the case of its ASCII letters", () => {
        repository.insert(quizOf());

        expect([repository.isNameTaken("Culture générale", QUIZ_ID), repository.isNameTaken("CULTURE générale", QUIZ_ID)]).toEqual([false, false]);
    });
});

describe("US-008/CA-4 - The name of a quiz is taken whatever the case of its accented letters", () => {
    it.each([
        ["uppercase", "Culture générale", "CULTURE GÉNÉRALE"],
        ["lowercase", "CULTURE GÉNÉRALE", "culture générale"],
    ])("should say that the name is taken when the asked name is in %s", (_description, storedName, askedName) => {
        repository.insert(quizOf({ name: storedName }));

        expect(repository.isNameTaken(askedName, ANOTHER_QUIZ_ID)).toBe(true);
    });
    it("should say that the name is not taken when the accents differ", () => {
        repository.insert(quizOf());

        expect(repository.isNameTaken("Culture generale", ANOTHER_QUIZ_ID)).toBe(false);
    });
    it("should say that the name is not taken by another quiz when the quiz asked about is the one that holds it", () => {
        repository.insert(quizOf());

        expect(repository.isNameTaken("CULTURE GÉNÉRALE", QUIZ_ID)).toBe(false);
    });
});

describe("US-008/schema - the name of a quiz is unique whatever the case of its ASCII letters", () => {
    it("should refuse a second quiz whose name differs from the first by case only", () => {
        repository.insert(quizOf());

        expect(() => repository.insert(quizOf({ id: quizIdOf("019d6c17-1c08-7161-9358-fe4a116fa3aa"), name: "CULTURE générale" }))).toThrow(/UNIQUE/);
    });
});

describe("US-008/CA-24 - SqliteQuizRepository.getById(id)", () => {
    it("should return the quiz with its questions in the order they were stored, and not in the order of their ids", () => {
        const reversed = [...QUESTION_IDS].reverse();
        repository.insert(quizOf({ question_ids: reversed }));

        expect(repository.getById(QUIZ_ID)).toEqual(quizOf({ question_ids: reversed }));
    });
    it("should return nothing for an id that is not the id of a quiz", () => {
        repository.insert(quizOf());

        expect(repository.getById(quizIdOf("019d6c17-1c08-7161-9358-fe4a116fa3bb"))).toBeUndefined();
    });
    it("should return only the questions of the quiz asked for when another quiz exists", () => {
        const otherQuizId = quizIdOf("019d6c17-1c08-7161-9358-fe4a116fa3cc");
        repository.insert(quizOf());
        repository.insert(quizOf({ id: otherQuizId, name: "Autre quiz", question_ids: [...QUESTION_IDS].reverse() }));

        expect(repository.getById(QUIZ_ID)?.question_ids).toEqual(QUESTION_IDS);
    });
});

describe("US-008/CA-27, CA-30 and CA-31 - SqliteQuizRepository.update(quiz)", () => {
    const OTHER_QUIZ_ID = quizIdOf("019d6c17-1c08-7161-9358-fe4a116fa3cc");
    const UPDATED_AT = "2026-11-29T08:00:00.000Z";

    it("should replace the name and the last update date of the quiz and keep its creation date", () => {
        repository.insert(quizOf());

        repository.update(quizOf({ name: "Culture générale révisée", last_updated_at: UPDATED_AT }));

        expect(repository.getById(QUIZ_ID)).toEqual(quizOf({ name: "Culture générale révisée", last_updated_at: UPDATED_AT }));
    });
    it("should replace the questions by the new list, in the order of the array and not in the order of their ids", () => {
        const reordered = [...QUESTION_IDS.slice(5), ...QUESTION_IDS.slice(0, 4).reverse()];
        repository.insert(quizOf());

        repository.update(quizOf({ question_ids: reordered, last_updated_at: UPDATED_AT }));

        expect(repository.getById(QUIZ_ID)?.question_ids).toEqual(reordered);
        expect(database.prepare("SELECT COUNT(*) FROM T_QUIZ_QUESTION_QQN").pluck().get()).toBe(9);
    });
    it("should leave the other quizzes as they are", () => {
        const other = quizOf({ id: OTHER_QUIZ_ID, name: "Autre quiz", question_ids: [...QUESTION_IDS].reverse() });
        repository.insert(quizOf());
        repository.insert(other);

        repository.update(quizOf({ name: "Culture générale révisée", question_ids: QUESTION_IDS.slice(0, 10), last_updated_at: UPDATED_AT }));

        expect(repository.getById(OTHER_QUIZ_ID)).toEqual(other);
    });
});

describe("US-008/atomicity - SqliteQuizRepository.update(quiz) writes in a single transaction", () => {
    const UNKNOWN_QUESTION_ID = questionIdOf("019d6c17-1c08-7161-9358-fe4a116fb399");

    it("should leave the name, the last update date and the questions of the quiz as they were when the last link cannot be written", () => {
        repository.insert(quizOf());
        const withUnknownLast = [...QUESTION_IDS.slice(0, 9).reverse(), UNKNOWN_QUESTION_ID];

        expect(() => repository.update(quizOf({ name: "Culture générale révisée", question_ids: withUnknownLast, last_updated_at: "2026-11-29T08:00:00.000Z" }))).toThrow(/FOREIGN KEY/);

        expect(repository.getById(QUIZ_ID)).toEqual(quizOf());
    });
    it("should leave the questions of the quiz as they were when its new name is taken by another quiz", () => {
        repository.insert(quizOf());
        repository.insert(quizOf({ id: quizIdOf("019d6c17-1c08-7161-9358-fe4a116fa3cc"), name: "Autre quiz" }));

        expect(() => repository.update(quizOf({ name: "AUTRE quiz", question_ids: [...QUESTION_IDS].reverse() }))).toThrow(/UNIQUE/);

        expect(repository.getById(QUIZ_ID)).toEqual(quizOf());
    });
});

describe("US-008/CA-36, CA-37 and CA-40 - SqliteQuizRepository.delete(id) removes the quiz and its links to its questions", () => {
    it("should remove the quiz and each of its links, and keep the questions", () => {
        repository.insert(quizOf());

        repository.delete(QUIZ_ID);

        expect(repository.getById(QUIZ_ID)).toBeUndefined();
        expect(database.prepare("SELECT COUNT(*) FROM T_QUIZ_QUESTION_QQN").pluck().get()).toBe(0);
        expect(database.prepare("SELECT COUNT(*) FROM T_QUESTION_QST").pluck().get()).toBe(10);
    });
    it("should leave the other quizzes and their links as they are", () => {
        const other = quizOf({ id: ANOTHER_QUIZ_ID, name: "Autre quiz", question_ids: [...QUESTION_IDS].reverse() });
        repository.insert(quizOf());
        repository.insert(other);

        repository.delete(QUIZ_ID);

        expect(repository.getById(ANOTHER_QUIZ_ID)).toEqual(other);
    });
    it("should leave the stored quizzes as they are when no quiz has the id", () => {
        repository.insert(quizOf());

        expect(() => repository.delete(ANOTHER_QUIZ_ID)).not.toThrow();

        expect(repository.getById(QUIZ_ID)).toEqual(quizOf());
    });
    it("should leave the links of the quiz when the quiz itself cannot be removed", () => {
        repository.insert(quizOf());
        database.prepare("CREATE TRIGGER T_QUIZ_REFUSES_DELETE BEFORE DELETE ON T_QUIZ_QUZ BEGIN SELECT RAISE(ABORT, 'refused'); END").run();

        expect(() => repository.delete(QUIZ_ID)).toThrow(/refused/);

        expect(repository.getById(QUIZ_ID)).toEqual(quizOf());
    });
});

describe("US-008/CA-43 - SqliteQuizRepository.containsQuestion(questionId) tells whether a quiz holds a question", () => {
    const OUTSIDE_QUESTION_ID = questionIdOf("019d6c17-1c08-7161-9358-fe4a116fb398");

    beforeEach(() => {
        new SqliteQuestionRepository(database).insert({
            id: OUTSIDE_QUESTION_ID, type: "SPEED", theme_id: THEME_ID, title: "Question hors de tout quiz", correct_answer: "Réponse", level: 1, time_limit: 30, points: 10,
            image_path: null, audio_path: null, created_at: "2026-11-28T09:30:00.000Z", last_updated_at: null
        });
    });

    it("should answer true for every question linked to a quiz, whatever its place", () => {
        repository.insert(quizOf());

        expect(QUESTION_IDS.map(id => repository.containsQuestion(id))).toEqual(QUESTION_IDS.map(() => true));
    });
    it("should answer false for a question that no quiz holds, even when other quizzes exist", () => {
        repository.insert(quizOf());

        expect(repository.containsQuestion(OUTSIDE_QUESTION_ID)).toBe(false);
    });
    it("should answer false when there is no quiz", () => {
        expect(QUESTION_IDS.some(id => repository.containsQuestion(id))).toBe(false);
    });
});

describe("US-008/CA-15, CA-16 and CA-18 - SqliteQuizRepository.count(name)", () => {
    it("should count no quiz when there is none", () => {
        expect(repository.count("")).toBe(0);
    });
    it("should count every stored quiz", () => {
        repository.insert(quizOf());
        repository.insert(quizOf({ id: quizIdOf("019d6c17-1c08-7161-9358-fe4a116fa3dd"), name: "Autre quiz" }));

        expect(repository.count("")).toBe(2);
    });
    it("should count only the quizzes whose name contains the text, whatever the case of its ASCII letters", () => {
        insertQuizNumber(1, "2026-11-28T10:00:00.000Z", "Culture générale");
        insertQuizNumber(2, "2026-11-28T11:00:00.000Z", "Histoire de France");
        insertQuizNumber(3, "2026-11-28T12:00:00.000Z", "Ma CULTURE");

        expect(repository.count("culture")).toBe(2);
    });
});

describe("US-008/CA-15 and CA-19 - SqliteQuizRepository.getAll(page, limit)", () => {
    it("should return the quiz with its identity and the summary of its questions", () => {
        repository.insert(quizOf());

        expect(repository.getAll(1, 20, "")).toEqual([{
            id: QUIZ_ID,
            name: "Culture générale",
            created_at: "2026-11-28T10:00:00.000Z",
            last_updated_at: null,
            question_summary: {
                total: 10,
                by_level: { "1": { MCQ: 0, SPEED: 10 }, "2": NO_QUESTION, "3": NO_QUESTION, "4": NO_QUESTION, "5": NO_QUESTION }
            }
        }]);
    });
});

function insertQuizNumber(number: number, createdAt: string, name = `Quiz numéro ${number}`): QuizId {
    const id = quizIdOf(`019d6c17-1c08-7161-9358-fe4a116fa4${String(number).padStart(2, "0")}`);
    repository.insert(quizOf({ id, name, created_at: createdAt }));
    return id;
}

describe("US-008/CA-17 - SqliteQuizRepository.getAll(page, limit) orders the quizzes from the newest", () => {
    it("should list the quizzes by decreasing creation date, whatever the order they were stored in", () => {
        const oldest = insertQuizNumber(1, "2026-11-28T10:00:00.000Z");
        const newest = insertQuizNumber(2, "2026-11-28T12:00:00.000Z");
        const middle = insertQuizNumber(3, "2026-11-28T11:00:00.000Z");

        expect(repository.getAll(1, 20, "").map(quiz => quiz.id)).toEqual([newest, middle, oldest]);
    });
    it("should list first, among quizzes created at the same instant, the one with the greatest id (the most recent id of a UUIDv7)", () => {
        const first = insertQuizNumber(1, "2026-11-28T10:00:00.000Z");
        const second = insertQuizNumber(2, "2026-11-28T10:00:00.000Z");
        const third = insertQuizNumber(3, "2026-11-28T10:00:00.000Z");

        expect(repository.getAll(1, 20, "").map(quiz => quiz.id)).toEqual([third, second, first]);
    });
});

describe("US-008/CA-20 and CA-23 - SqliteQuizRepository.getAll(page, limit) returns the page asked for", () => {
    it.each([
        [1, 2, [5, 4]],
        [2, 2, [3, 2]],
        [3, 2, [1]],
        [4, 2, []],
        [1, 20, [5, 4, 3, 2, 1]]
    ])("should return, for page %i of %i quizzes, the quizzes numbered %j", (page, limit, numbers) => {
        const ids = [1, 2, 3, 4, 5].map(number => insertQuizNumber(number, `2026-11-28T1${number}:00:00.000Z`));

        expect(repository.getAll(page, limit, "").map(quiz => quiz.id)).toEqual(numbers.map(number => ids[number - 1]));
    });
});

describe("US-008/CA-19 - SqliteQuizRepository.getAll(page, limit) summarises the questions of each quiz", () => {
    function insertQuestion(number: number, type: "MCQ" | "SPEED", level: number): QuestionId {
        const id = questionIdOf(`019d6c17-1c08-7161-9358-fe4a116fc3${String(number).padStart(2, "0")}`);
        const base = { id, theme_id: THEME_ID, title: `Question de résumé ${number}`, correct_answer: "A", level, time_limit: 30, points: 10, image_path: null, audio_path: null, created_at: "2026-11-28T09:30:00.000Z", last_updated_at: null };
        new SqliteQuestionRepository(database).insert(type === "MCQ" ? { ...base, type, choices: ["A", "B", "C", "D"] } : { ...base, type });
        return id;
    }

    it("should count the questions of each quiz by level and by type, and only the questions of that quiz", () => {
        const questionIds = [insertQuestion(1, "MCQ", 2), insertQuestion(2, "MCQ", 2), insertQuestion(3, "SPEED", 5), insertQuestion(4, "MCQ", 4)];
        insertQuizNumber(1, "2026-11-28T10:00:00.000Z");
        repository.insert(quizOf({ id: quizIdOf("019d6c17-1c08-7161-9358-fe4a116fa4ff"), name: "Quiz mêlé", created_at: "2026-11-28T11:00:00.000Z", question_ids: questionIds }));

        const [mixed, plain] = repository.getAll(1, 20, "");

        expect(mixed?.question_summary).toEqual({
            total: 4,
            by_level: { "1": { MCQ: 0, SPEED: 0 }, "2": { MCQ: 2, SPEED: 0 }, "3": { MCQ: 0, SPEED: 0 }, "4": { MCQ: 1, SPEED: 0 }, "5": { MCQ: 0, SPEED: 1 } }
        });
        expect(plain?.question_summary.total).toBe(10);
    });
});

describe("US-008/CA-18 - SqliteQuizRepository.getAll(page, limit, name) keeps the quizzes whose name contains the text", () => {
    it.each([
        ["culture", [3, 1]],
        ["CULTURE", [3, 1]],
        ["ulTUR", [3, 1]],
        ["Culture générale", [1]]
    ])("should keep the quizzes whose name contains %s, whatever the case of its ASCII letters: the quizzes numbered %j", (name, numbers) => {
        const ids = [
            insertQuizNumber(1, "2026-11-28T10:00:00.000Z", "Culture générale"),
            insertQuizNumber(2, "2026-11-28T11:00:00.000Z", "Histoire de France"),
            insertQuizNumber(3, "2026-11-28T12:00:00.000Z", "Ma CULTURE")
        ];

        expect(repository.getAll(1, 20, name).map(quiz => quiz.id)).toEqual(numbers.map(number => ids[number - 1]));
    });

    it.each(["%", "_", "C%e", "Cultur_"])("should read %s as the characters it is, and not as a wildcard of LIKE (no name can hold them)", (name) => {
        insertQuizNumber(1, "2026-11-28T10:00:00.000Z", "Culture générale");

        expect(repository.getAll(1, 20, name)).toEqual([]);
    });
    it.each([" Histoire", "Histoire "])("should keep the blanks around the text %j: the text is looked for as written", (name) => {
        insertQuizNumber(1, "2026-11-28T10:00:00.000Z", "Histoire");

        expect(repository.getAll(1, 20, name)).toEqual([]);
    });
});

describe("US-008/CA-39 - SqliteQuizRepository.hide(id) takes a played quiz out of the quizzes and keeps it for its games", () => {
    it("should no longer read, list nor count the quiz, and keep the others", () => {
        const other = quizOf({ id: ANOTHER_QUIZ_ID, name: "Autre quiz" });
        repository.insert(quizOf());
        repository.insert(other);

        repository.hide(QUIZ_ID);

        expect(repository.getById(QUIZ_ID)).toBeUndefined();
        expect(repository.getById(ANOTHER_QUIZ_ID)).toEqual(other);
        expect(repository.getAll(1, 20, "").map(quiz => quiz.id)).toEqual([ANOTHER_QUIZ_ID]);
        expect(repository.count("")).toBe(1);
    });
    it("should find the hidden quiz by no name, neither its own nor its id", () => {
        repository.insert(quizOf());

        repository.hide(QUIZ_ID);

        expect(["Culture", QUIZ_ID].map(name => [repository.getAll(1, 20, name), repository.count(name)])).toEqual([[[], 0], [[], 0]]);
    });
    it("should free the name of the quiz, for a new quiz then for the same name hidden a second time", () => {
        repository.insert(quizOf());
        repository.hide(QUIZ_ID);

        expect(repository.isNameTaken("Culture générale", ANOTHER_QUIZ_ID)).toBe(false);
        repository.insert(quizOf({ id: ANOTHER_QUIZ_ID }));
        expect(() => repository.hide(ANOTHER_QUIZ_ID)).not.toThrow();
    });
    it("should still give the quiz, with its name and its ordered questions, to who asks for the hidden ones too", () => {
        const quiz = quizOf({ question_ids: [...QUESTION_IDS].reverse() });
        repository.insert(quiz);
        repository.hide(QUIZ_ID);

        expect(repository.getEvenHidden(QUIZ_ID)).toEqual(quiz);
    });
    it("should give a quiz that is not hidden too, and nothing for the id of no quiz", () => {
        repository.insert(quizOf());

        expect(repository.getEvenHidden(QUIZ_ID)).toEqual(quizOf());
        expect(repository.getEvenHidden(ANOTHER_QUIZ_ID)).toBeUndefined();
    });
});

describe("US-008/CA-43 and US-005/CA-44a - SqliteQuizRepository tells the questions of the quizzes from those of the hidden ones", () => {
    it("should tell a question of a quiz in a quiz, and not in a hidden one", () => {
        repository.insert(quizOf());

        expect(QUESTION_IDS.slice(0, 1).map(id => [repository.containsQuestion(id), repository.isInHiddenQuiz(id)])).toEqual([[true, false]]);
    });
    it("should tell a question of a hidden quiz in a hidden quiz, and no longer in a quiz", () => {
        repository.insert(quizOf({ question_ids: QUESTION_IDS.slice(0, 9) }));
        repository.hide(QUIZ_ID);

        expect(QUESTION_IDS.slice(8).map(id => [repository.containsQuestion(id), repository.isInHiddenQuiz(id)])).toEqual([[false, true], [false, false]]);
    });
});

describe("US-010/CA-47 - SqliteQuizRepository.purgeHidden(id) removes a hidden quiz for good", () => {
    it("should remove the hidden quiz and its links, and no other hidden quiz", () => {
        repository.insert(quizOf());
        repository.insert(quizOf({ id: ANOTHER_QUIZ_ID, name: "Autre quiz" }));
        repository.hide(QUIZ_ID);
        repository.hide(ANOTHER_QUIZ_ID);

        repository.purgeHidden(QUIZ_ID);

        expect(repository.getEvenHidden(QUIZ_ID)).toBeUndefined();
        expect(repository.getEvenHidden(ANOTHER_QUIZ_ID)?.question_ids).toEqual(QUESTION_IDS);
        expect(database.prepare("SELECT COUNT(*) FROM T_QUIZ_QUESTION_QQN WHERE QQN_QUIZ_ID = ?").pluck().get(QUIZ_ID)).toBe(0);
    });
    it("should leave a quiz that is not hidden as it is", () => {
        repository.insert(quizOf());

        repository.purgeHidden(QUIZ_ID);

        expect(repository.getById(QUIZ_ID)).toEqual(quizOf());
    });
});

describe("US-008/schema - SqliteQuizRepository opens a database made before a quiz could be hidden", () => {
    it("should keep the quizzes already stored, hide them like the others, and open the database again", () => {
        repository.insert(quizOf());
        database.prepare("ALTER TABLE T_QUIZ_QUZ DROP COLUMN QUZ_HIDDEN_NAME").run();

        const reopened = new SqliteQuizRepository(database);

        expect(reopened.getById(QUIZ_ID)).toEqual(quizOf());
        reopened.hide(QUIZ_ID);
        expect(new SqliteQuizRepository(database).getEvenHidden(QUIZ_ID)).toEqual(quizOf());
    });
});
