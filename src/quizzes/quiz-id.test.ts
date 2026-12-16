import { describe, expect, it } from "vitest";
import { QuizId, quizIdOf } from "./quiz-id";
import { gameIdOf } from "../games/game-id";
import { Game } from "../games/game.interface";
import { StartedGame } from "../games/started-game.interface";
import { GameRepository } from "../games/game-repository.interface";
import { QuizExistenceChecker } from "../games/quiz-existence-checker.interface";
import { QuizSummaries } from "../games/quiz-summaries.interface";
import { QuizQuestionOrderLookup } from "../games/quiz-question-order-lookup.interface";
import { QuizGames } from "./quiz-games.interface";
import { QuizRepository } from "./quiz-repository.interface";
import { Quiz } from "./quiz.interface";
import { CreatedQuiz } from "./created-quiz.interface";
import { QuizListItem } from "./quiz-list-item.interface";

describe("QuizId - the identifier of a quiz, as the quizzes, the games and the pilot read it", () => {
    it("should be the very string it is made of, for the JSON, the SQL and the logs", () => {
        expect(quizIdOf("019d6cdd-0000-7000-8000-000000000003")).toBe("019d6cdd-0000-7000-8000-000000000003");
    });

    it("should not take a string that is not made a QuizId (checked by tsc --noEmit)", () => {
        // @ts-expect-error a plain string is not a QuizId: it is made one by quizIdOf only.
        const id: QuizId = "019d6cdd-0000-7000-8000-000000000003";
        expect(id).toBe("019d6cdd-0000-7000-8000-000000000003");
    });

    it("should keep the quiz of a game of the CRUD from taking a plain string (checked by tsc --noEmit)", () => {
        const fields = { id: gameIdOf("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7b"), status: "PENDING" as const, created_at: "2026-12-16T10:00:00.000Z", last_updated_at: null };
        // @ts-expect-error a plain string is not a QuizId: the quiz of a Game is made by quizIdOf.
        const game: Game = { ...fields, quiz_id: "0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c", participants: [] };
        // @ts-expect-error a plain string is not a QuizId: the quiz of a StartedGame is made by quizIdOf.
        const started: StartedGame = { ...fields, quiz_id: "0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c", participants: [] };
        expect([game.quiz_id, started.quiz_id]).toEqual(["0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c", "0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c"]);
    });

    it("should keep the quiz of the quizzes from taking a plain string (checked by tsc --noEmit)", () => {
        // @ts-expect-error a plain string is not a QuizId: the id of a Quiz is made by quizIdOf.
        const quiz: Quiz = { id: "0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c", name: "Culture", question_ids: [], created_at: "2026-12-16T10:00:00.000Z", last_updated_at: null };
        const reads = (repository: QuizRepository) => {
            // @ts-expect-error a plain string is not a QuizId: the repository reads a quiz by its QuizId.
            repository.getById("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c");
            // @ts-expect-error a plain string is not a QuizId: the repository deletes a quiz by its QuizId.
            repository.delete("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c");
            // @ts-expect-error a plain string is not a QuizId: the quiz excepted from the name check is a QuizId.
            repository.isNameTaken("Culture", "0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c");
        };
        expect([quiz.id, reads]).toEqual(["0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c", reads]);
    });

    it("should keep the ports of the games of a quiz from taking a plain string (checked by tsc --noEmit)", () => {
        const asks = (quizGames: QuizGames, gameRepository: GameRepository) => {
            // @ts-expect-error a plain string is not a QuizId: the games of a quiz are asked by its QuizId.
            quizGames.hasActiveGameOf("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c");
            // @ts-expect-error a plain string is not a QuizId: the finished games of a quiz are removed by its QuizId.
            quizGames.deleteFinishedOf("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c");
            // @ts-expect-error a plain string is not a QuizId: the repository of the games is asked by a QuizId.
            gameRepository.hasActiveGameOf("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c");
            // @ts-expect-error a plain string is not a QuizId: the repository of the games removes by a QuizId.
            gameRepository.deleteFinishedOf("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c");
        };
        expect(asks).toBeTypeOf("function");
    });

    it("should keep the ports of a game on a quiz from taking a plain string (checked by tsc --noEmit)", () => {
        const asks = (existence: QuizExistenceChecker, summaries: QuizSummaries, orders: QuizQuestionOrderLookup) => {
            // @ts-expect-error a plain string is not a QuizId: the existence of a quiz is asked by its QuizId.
            existence.exists("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c");
            // @ts-expect-error a plain string is not a QuizId: the summary of a quiz is asked by its QuizId.
            summaries.summaryOf("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c");
            // @ts-expect-error a plain string is not a QuizId: the order of the questions of a quiz is asked by its QuizId.
            orders.getById("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c");
        };
        expect(asks).toBeTypeOf("function");
    });

    it("should keep the answers of the quizzes from taking a plain string (checked by tsc --noEmit)", () => {
        // @ts-expect-error a plain string is not a QuizId: the id of a CreatedQuiz is made by quizIdOf.
        const created: CreatedQuiz = { id: "0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c", name: "Culture", question_count: 10, created_at: "2026-12-16T10:00:00.000Z", last_updated_at: null };
        // @ts-expect-error a plain string is not a QuizId: the id of a QuizListItem is made by quizIdOf.
        const item: QuizListItem = { id: "0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c", name: "Culture", created_at: "2026-12-16T10:00:00.000Z", last_updated_at: null, question_summary: { total: 0, by_level: {} } };
        expect([created.id, item.id]).toEqual(["0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c", "0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c"]);
    });
});
