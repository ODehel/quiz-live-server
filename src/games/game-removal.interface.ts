import { GameId } from "./game-id";

export interface GameRemoval {
    // Removes the game, whatever its status, with all that was kept for it alone; false when no game has that id.
    delete(id: GameId): boolean;
}
