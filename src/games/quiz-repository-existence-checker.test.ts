import { beforeEach, describe, expect, it, vi } from "vitest";
import { QuizRepository } from "../quizzes/quiz-repository.interface";
import { Quiz } from "../quizzes/quiz.interface";
import { QuizRepositoryExistenceChecker } from "./quiz-repository-existence-checker";
import { quizIdOf } from "../quizzes/quiz-id";

describe("US-010/CA-6 - Quiz existence checked against the quiz repository", () => {
    let quizRepository: QuizRepository;
    let checker: QuizRepositoryExistenceChecker;

    beforeEach(() => {
        quizRepository = { getById: vi.fn() } as unknown as QuizRepository;
        checker = new QuizRepositoryExistenceChecker(quizRepository);
    });

    it("tells that a quiz found by the repository exists", () => {
        const knownQuiz = { id: "019d6cdd-30db-7437-ac57-5826c0695222", name: "Culture générale" } as Quiz;
        vi.mocked(quizRepository.getById).mockImplementation(id => id === knownQuiz.id ? knownQuiz : undefined);

        expect(checker.exists(knownQuiz.id)).toBe(true);
    });
    it("tells that a quiz unknown to the repository does not exist", () => {
        vi.mocked(quizRepository.getById).mockReturnValue(undefined);

        expect(checker.exists(quizIdOf("019d6cdd-30db-7437-ac57-5826c0695222"))).toBe(false);
    });
});
