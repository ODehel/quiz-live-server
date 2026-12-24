import { GameId } from "./game-id";
import { QuizId } from "../quizzes/quiz-id";
import { GameStatus } from "./game-status.interface";

// The game that a stop left in the middle of a question.
export interface InterruptedGame {
    id: GameId;
    status: GameStatus;
    quiz_id: QuizId;
    current_question_index: number;
}

export interface GameRecoveryRepository {
    // The game in QUESTION_TITLE, QUESTION_OPEN, QUESTION_BUZZED or QUESTION_CLOSED; undefined when there is none.
    getInterrupted(): InterruptedGame | undefined;
    // Moves the game to OPEN at its current question, or at the next one when it was closed, and answers that index; the read and the write are one transaction.
    // `id` is the game that getInterrupted answered, read in the same synchronous run: it exists.
    reopen(id: GameId, updatedAt: string): number;
}
