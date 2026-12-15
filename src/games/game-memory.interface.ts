import { GameId } from "./game-id";

// What the hub remembers of the question open in a game, which it forgets once the game is deleted.
export interface GameMemory {
    forgetGame(gameId: GameId): void;
}
