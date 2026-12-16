import { describe, expect, it } from "vitest";
import { GameId, gameIdOf } from "./game-id";
import { quizIdOf } from "../quizzes/quiz-id";
import { Game } from "./game.interface";
import { StartedGame } from "./started-game.interface";
import { GameRepository } from "./game-repository.interface";

const ID = "0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7b";
const QUIZ_ID = quizIdOf("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c");

describe("GameId - the identifier of a game, as the pilot reads it", () => {
    it("should be the very string it is made of, for the JSON, the SQL and the logs", () => {
        expect(gameIdOf("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7b")).toBe("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7b");
    });

    it("should not take a string that is not made a GameId (checked by tsc --noEmit)", () => {
        // @ts-expect-error a plain string is not a GameId: it is made one by gameIdOf only.
        const id: GameId = "0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7b";
        expect(id).toBe("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7b");
    });

    it("should keep the id of a game of the CRUD from taking a plain string (checked by tsc --noEmit)", () => {
        const fields = { quiz_id: QUIZ_ID, status: "PENDING" as const, created_at: "2026-12-16T10:00:00.000Z", last_updated_at: null };
        // @ts-expect-error a plain string is not a GameId: the id of a Game is made by gameIdOf.
        const game: Game = { ...fields, id: ID, participants: [] };
        // @ts-expect-error a plain string is not a GameId: the id of a StartedGame is made by gameIdOf.
        const started: StartedGame = { ...fields, id: ID, participants: [] };
        expect([game.id, started.id]).toEqual([ID, ID]);
    });

    it("should keep the CRUD port from reading a game by a plain string (checked by tsc --noEmit)", () => {
        const repository = { getById: () => undefined } as unknown as GameRepository;
        // @ts-expect-error a plain string is not a GameId: the port reads a game by the id gameIdOf made.
        expect(repository.getById(ID)).toBeUndefined();
    });
});
