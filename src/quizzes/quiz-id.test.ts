import { describe, expect, it } from "vitest";
import { QuizId, quizIdOf } from "./quiz-id";
import { gameIdOf } from "../games/game-id";
import { Game } from "../games/game.interface";
import { StartedGame } from "../games/started-game.interface";

describe("QuizId - the identifier of a quiz, as the pilot reads it", () => {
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
});
