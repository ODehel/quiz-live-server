import { beforeEach, describe, expect, it, vi } from "vitest";
import { QuizRepository } from "../quizzes/quiz-repository.interface";
import { QuestionAnswerLookup } from "./question-answer-lookup.interface";
import { RepositoriesQuestionUsage } from "./repositories-question-usage";

const QUESTION_ID = "019d6c17-1c08-7161-9358-fe4a116fb300";

describe("US-008/CA-43 and US-005/CA-44a - Question usage read from the quiz repository and the answers of a question", () => {
    let quizRepository: QuizRepository;
    let answerLookup: QuestionAnswerLookup;
    let usage: RepositoriesQuestionUsage;

    beforeEach(() => {
        quizRepository = { containsQuestion: vi.fn().mockReturnValue(false) } as unknown as QuizRepository;
        answerLookup = { hasAnswerFor: vi.fn().mockReturnValue(false) };
        usage = new RepositoriesQuestionUsage(quizRepository, answerLookup);
    });

    it("should tell that a question held by a quiz is in a quiz, asking the quiz repository about that question", () => {
        vi.mocked(quizRepository.containsQuestion).mockImplementation(id => id === QUESTION_ID);

        expect(usage.isInQuiz(QUESTION_ID)).toBe(true);
        expect(usage.isInQuiz("019d6c17-1c08-7161-9358-fe4a116fb301")).toBe(false);
    });

    it("should tell that a question with a recorded answer has answers, asking the answers about that question", () => {
        vi.mocked(answerLookup.hasAnswerFor).mockImplementation(id => id === QUESTION_ID);

        expect(usage.hasAnswers(QUESTION_ID)).toBe(true);
        expect(usage.hasAnswers("019d6c17-1c08-7161-9358-fe4a116fb301")).toBe(false);
    });

    it("should not mix the two answers up", () => {
        vi.mocked(quizRepository.containsQuestion).mockReturnValue(true);

        expect(usage.hasAnswers(QUESTION_ID)).toBe(false);
    });
});
