import { QuestionId } from "./question-id";

export interface QuizQuestionLookup {
    // Whether at least one quiz holds the question.
    containsQuestion(questionId: QuestionId): boolean;
}
