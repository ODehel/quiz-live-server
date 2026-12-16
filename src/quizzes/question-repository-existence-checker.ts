import { QuestionId } from "../questions/question-id";
import { QuestionRepository } from "../questions/question-repository.interface";
import { QuestionExistenceChecker } from "./question-existence-checker.interface";

export class QuestionRepositoryExistenceChecker implements QuestionExistenceChecker {
    constructor(private readonly repository: QuestionRepository) {
    }

    exists(questionId: QuestionId): boolean {
        return this.repository.getById(questionId) !== undefined;
    }
}
