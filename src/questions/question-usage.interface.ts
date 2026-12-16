import { QuestionId } from "./question-id";

export interface QuestionUsage {
    isInQuiz(questionId: QuestionId): boolean;
    hasAnswers(questionId: QuestionId): boolean;
}
