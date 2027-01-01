import { GameId } from "./game-id";

export interface GameCompletionAnnouncer {
    // Tells the buzzers connected now that the game, completed by force while it was OPEN, is over, with its final ranking; it never fails the completion.
    announce(gameId: GameId): Promise<void>;
}
