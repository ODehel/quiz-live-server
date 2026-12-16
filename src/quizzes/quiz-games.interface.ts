import { QuizId } from "./quiz-id";

export interface QuizGames {
    // Whether the game that is neither COMPLETED nor IN_ERROR is a game of the quiz.
    hasActiveGameOf(quizId: QuizId): boolean;
    // Removes the COMPLETED and IN_ERROR games of the quiz, with their participants and their answers.
    deleteFinishedOf(quizId: QuizId): void;
}
