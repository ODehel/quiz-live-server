import { QuizId } from "../quizzes/quiz-id";

export interface QuizExistenceChecker {
    exists(quizId: QuizId): boolean;
}
