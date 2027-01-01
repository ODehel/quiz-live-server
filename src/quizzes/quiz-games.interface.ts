import { QuizId } from "./quiz-id";

export interface QuizGames {
    // Whether the game that is neither COMPLETED nor IN_ERROR is a game of the quiz.
    hasActiveGameOf(quizId: QuizId): boolean;
    // Whether at least one game, whatever its status, is a game of the quiz.
    hasGameOf(quizId: QuizId): boolean;
}
