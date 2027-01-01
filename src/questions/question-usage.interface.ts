import { QuestionId } from "./question-id";

export interface QuestionUsage {
    isInQuiz(questionId: QuestionId): boolean;
    // Whether a game that is kept recorded an answer to the question, or played a quiz deleted since that holds it.
    wasPlayed(questionId: QuestionId): boolean;
}
