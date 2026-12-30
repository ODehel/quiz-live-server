import { GameId } from "./game-id";

export interface GameAbandonmentAnnouncer {
    // Tells the buzzers and the admin connected now that the game, deleted after it was started and before it was finished, is abandoned; it never fails the deletion.
    announce(gameId: GameId): void;
}
