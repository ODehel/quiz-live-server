import { QuestionId } from "./question-id";

export interface QuestionAnswerLookup {
    // Whether at least one answer is recorded for the question, in any game.
    hasAnswerFor(questionId: QuestionId): boolean;
}
