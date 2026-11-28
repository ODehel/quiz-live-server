import { QuizRepository } from "../quizzes/quiz-repository.interface";
import { QuizExistenceChecker } from "./quiz-existence-checker.interface";

export class QuizRepositoryExistenceChecker implements QuizExistenceChecker {
    constructor(private readonly repository: QuizRepository) {
    }

    exists(quizId: string): boolean {
        return this.repository.getById(quizId) !== undefined;
    }
}
