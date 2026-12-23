import { GameId } from "./game-id";

// What a write of the pilot throws once it failed every attempt and the game was put in IN_ERROR: whoever catches it tells the admin, and nothing is closed.
export class GameInErrorError extends Error {
    constructor(readonly gameId: GameId, cause: unknown) {
        super(`The game ${gameId} is in error: a write failed every attempt.`, { cause });
        this.name = "GameInErrorError";
    }
}
