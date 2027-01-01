import { beforeEach, describe, expect, it, vi } from "vitest";
import { NotFoundError } from "../common/not-found-error";
import { QuizRepository } from "../quizzes/quiz-repository.interface";
import { Quiz } from "../quizzes/quiz.interface";
import { QuizRepositoryQuizSummaries } from "./quiz-repository-quiz-summaries";
import { quizIdOf } from "../quizzes/quiz-id";

const QUIZ_ID = quizIdOf("019d6cdd-30db-7437-ac57-5826c0695222");

describe("US-010/CA-69 - Quiz summary read from the quiz repository", () => {
    let quizRepository: QuizRepository;
    let summaries: QuizRepositoryQuizSummaries;

    beforeEach(() => {
        quizRepository = { getEvenHidden: vi.fn() } as unknown as QuizRepository;
        summaries = new QuizRepositoryQuizSummaries(quizRepository);
    });

    it("gives the name of the quiz, even deleted since, and the number of its questions", () => {
        vi.mocked(quizRepository.getEvenHidden).mockImplementation(id => id === QUIZ_ID ? { id: QUIZ_ID, name: "Culture générale", question_ids: ["q1", "q2", "q3"] } as Quiz : undefined);

        expect(summaries.summaryOf(QUIZ_ID)).toEqual({ name: "Culture générale", question_count: 3 });
    });
    it("throws NotFoundError for a quiz unknown to the repository", () => {
        vi.mocked(quizRepository.getEvenHidden).mockReturnValue(undefined);

        expect(() => summaries.summaryOf(QUIZ_ID)).toThrow(NotFoundError);
    });
});
