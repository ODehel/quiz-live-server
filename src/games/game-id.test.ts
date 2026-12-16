import { describe, expect, it } from "vitest";
import { GameId, gameIdOf } from "./game-id";

describe("GameId - the identifier of a game, as the pilot reads it", () => {
    it("should be the very string it is made of, for the JSON, the SQL and the logs", () => {
        expect(gameIdOf("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7b")).toBe("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7b");
    });

    it("should not take a string that is not made a GameId (checked by tsc --noEmit)", () => {
        // @ts-expect-error a plain string is not a GameId: it is made one by gameIdOf only.
        const id: GameId = "0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7b";
        expect(id).toBe("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7b");
    });
});
