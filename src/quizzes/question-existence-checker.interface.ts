import { QuestionId } from "../questions/question-id";

export interface QuestionExistenceChecker {
    exists(questionId: QuestionId): boolean;
}
