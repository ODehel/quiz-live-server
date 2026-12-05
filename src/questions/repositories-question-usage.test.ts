import { beforeEach, describe, expect, it, vi } from "vitest";
import { GameRepository } from "../games/game-repository.interface";
import { QuizRepository } from "../quizzes/quiz-repository.interface";
import { RepositoriesQuestionUsage } from "./repositories-question-usage";

const QUESTION_ID = "019d6c17-1c08-7161-9358-fe4a116fb300";

describe("US-008/CA-43 and US-005/CA-44a - Question usage read from the quiz and game repositories", () => {
    let quizRepository: QuizRepository;
    let gameRepository: GameRepository;
    let usage: RepositoriesQuestionUsage;

    beforeEach(() => {
        quizRepository = { containsQuestion: vi.fn().mockReturnValue(false) } as unknown as QuizRepository;
        gameRepository = { hasAnswerFor: vi.fn().mockReturnValue(false) } as unknown as GameRepository;
        usage = new RepositoriesQuestionUsage(quizRepository, gameRepository);
    });

    it("should tell that a question held by a quiz is in a quiz, asking the quiz repository about that question", () => {
        vi.mocked(quizRepository.containsQuestion).mockImplementation(id => id === QUESTION_ID);

        expect(usage.isInQuiz(QUESTION_ID)).toBe(true);
        expect(usage.isInQuiz("019d6c17-1c08-7161-9358-fe4a116fb301")).toBe(false);
    });

    it("should tell that a question with a recorded answer has answers, asking the game repository about that question", () => {
        vi.mocked(gameRepository.hasAnswerFor).mockImplementation(id => id === QUESTION_ID);

        expect(usage.hasAnswers(QUESTION_ID)).toBe(true);
        expect(usage.hasAnswers("019d6c17-1c08-7161-9358-fe4a116fb301")).toBe(false);
    });

    it("should not mix the two answers up", () => {
        vi.mocked(quizRepository.containsQuestion).mockReturnValue(true);

        expect(usage.hasAnswers(QUESTION_ID)).toBe(false);
    });
});
