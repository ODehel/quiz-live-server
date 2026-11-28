export interface QuestionExistenceChecker {
    exists(questionId: string): boolean;
}
