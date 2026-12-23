import { GameId } from "./game-id";
import { GameStatus } from "./game-status.interface";

// The game that a stop left in the middle of a question.
export interface InterruptedGame {
    id: GameId;
    status: GameStatus;
}

export interface GameRecoveryRepository {
    // The game in QUESTION_TITLE, QUESTION_OPEN, QUESTION_BUZZED or QUESTION_CLOSED; undefined when there is none.
    getInterrupted(): InterruptedGame | undefined;
    // Moves the game to OPEN at the first question that has no saved answers, and answers that index; the count and the write are one transaction.
    reopen(id: GameId, updatedAt: string): number;
}
