import { QuestionRepository } from "../questions/question-repository.interface";
import { QuestionExistenceChecker } from "./question-existence-checker.interface";

export class QuestionRepositoryExistenceChecker implements QuestionExistenceChecker {
    constructor(private readonly repository: QuestionRepository) {
    }

    exists(questionId: string): boolean {
        return this.repository.getById(questionId) !== undefined;
    }
}
