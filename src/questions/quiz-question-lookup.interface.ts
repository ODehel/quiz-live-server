import { QuestionId } from "./question-id";

export interface QuizQuestionLookup {
    // Whether at least one quiz holds the question.
    containsQuestion(questionId: QuestionId): boolean;
    // Whether at least one quiz deleted since, and kept for its games, holds the question.
    isInHiddenQuiz(questionId: QuestionId): boolean;
}
