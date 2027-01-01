import { QuizId } from "../quizzes/quiz-id";

export interface HiddenQuizzes {
    // Removes the quiz for good when it was deleted and only kept for its games; any other quiz is kept.
    purgeHidden(quizId: QuizId): void;
}
