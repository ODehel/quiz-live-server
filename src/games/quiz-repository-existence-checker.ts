import { QuizId } from "../quizzes/quiz-id";
import { QuizRepository } from "../quizzes/quiz-repository.interface";
import { QuizExistenceChecker } from "./quiz-existence-checker.interface";

export class QuizRepositoryExistenceChecker implements QuizExistenceChecker {
    constructor(private readonly repository: QuizRepository) {
    }

    exists(quizId: QuizId): boolean {
        return this.repository.getById(quizId) !== undefined;
    }
}
