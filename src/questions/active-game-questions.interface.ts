import { QuestionId } from "./question-id";

export interface ActiveGameQuestions {
    // Whether the quiz of the active game (neither COMPLETED nor IN_ERROR) holds the question.
    isInActiveGame(questionId: QuestionId): boolean;
}
