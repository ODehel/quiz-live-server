import { beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { SqliteTransaction } from "../infrastructure/sqlite-transaction";
import { SqliteQuestionRepository } from "../questions/sqlite-question-repository";
import { SqliteThemeRepository } from "../themes/sqlite-theme-repository";
import { SqliteQuizRepository } from "../quizzes/sqlite-quiz-repository";
import { quizIdOf } from "../quizzes/quiz-id";
import { gameIdOf } from "./game-id";
import { QuizPurgingGameRemoval } from "./quiz-purging-game-removal";
import { SqliteGameRepository } from "./sqlite-game-repository";

const QUIZ_ID = quizIdOf("019d6cdd-30db-7437-ac57-5826c0695222");
const GAME_ID = gameIdOf("019d9a00-0000-7000-8000-000000000001");
const OTHER_GAME_ID = gameIdOf("019d9a00-0000-7000-8000-000000000002");

let database: Database.Database;
let quizzes: SqliteQuizRepository;
let games: SqliteGameRepository;
let removal: QuizPurgingGameRemoval;

beforeEach(() => {
    database = new Database(":memory:");
    // The tables that the quizzes and the answers refer to.
    new SqliteThemeRepository(database);
    new SqliteQuestionRepository(database);
    quizzes = new SqliteQuizRepository(database);
    games = new SqliteGameRepository(database);
    removal = new QuizPurgingGameRemoval(new SqliteTransaction(database), games, quizzes);
    quizzes.insert({ id: QUIZ_ID, name: "Culture générale", question_ids: [], created_at: "2026-11-28T08:00:00.000Z", last_updated_at: null });
    [GAME_ID, OTHER_GAME_ID].forEach(id => games.insertIfNoActiveGame({ id, quiz_id: QUIZ_ID, status: "COMPLETED", created_at: "2026-11-28T10:00:00.000Z", last_updated_at: null, participants: [] }));
});

describe("US-010/CA-47 and US-008/CA-39 - QuizPurgingGameRemoval.delete(id) removes a game, and its deleted quiz with its last game", () => {
    it("should keep the deleted quiz as long as another of its games is kept, then remove it with the last one", () => {
        quizzes.hide(QUIZ_ID);

        expect(removal.delete(GAME_ID)).toBe(true);
        expect([games.getById(GAME_ID), quizzes.getEvenHidden(QUIZ_ID)?.name]).toEqual([undefined, "Culture générale"]);

        expect(removal.delete(OTHER_GAME_ID)).toBe(true);
        expect(quizzes.getEvenHidden(QUIZ_ID)).toBeUndefined();
    });
    it("should keep a quiz that is not deleted once its last game is removed", () => {
        removal.delete(GAME_ID);
        removal.delete(OTHER_GAME_ID);

        expect(quizzes.getById(QUIZ_ID)?.id).toBe(QUIZ_ID);
    });
    it("should answer false and remove nothing when no game has the id", () => {
        expect(removal.delete(gameIdOf("019d9a00-0000-7000-8000-000000000009"))).toBe(false);
        expect(games.count()).toBe(2);
    });
    it("should keep the last game when its deleted quiz cannot be removed", () => {
        quizzes.hide(QUIZ_ID);
        removal.delete(GAME_ID);
        database.prepare("CREATE TRIGGER T_QUIZ_REFUSES_DELETE BEFORE DELETE ON T_QUIZ_QUZ BEGIN SELECT RAISE(ABORT, 'refused'); END").run();

        expect(() => removal.delete(OTHER_GAME_ID)).toThrow(/refused/);

        expect(games.count()).toBe(1);
    });
});
