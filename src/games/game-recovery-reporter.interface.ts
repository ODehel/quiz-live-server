import { GameId } from "./game-id";
import { GameStatus } from "./game-status.interface";

export interface RecoveredGame {
    gameId: GameId;
    oldStatus: GameStatus;
    newQuestionIndex: number;
}

// The game is unknown when the failure is the search of the game.
export interface UnrecoveredGame {
    gameId: GameId | undefined;
    error: string;
}

export interface GameRecoveryReporter {
    // The game left in a question was reopened (US-019 CA-21).
    recovered(game: RecoveredGame): void;
    // No game was left in a question (CA-22).
    nothingToRecover(): void;
    // The search of the game or the write that reopens it failed; the hub starts anyway (CA-23).
    failed(game: UnrecoveredGame): void;
}
