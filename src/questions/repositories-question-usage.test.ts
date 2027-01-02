import { beforeEach, describe, expect, it, vi } from "vitest";
import { ActiveGameQuestions } from "./active-game-questions.interface";
import { QuestionAnswerLookup } from "./question-answer-lookup.interface";
import { QuizQuestionLookup } from "./quiz-question-lookup.interface";
import { RepositoriesQuestionUsage } from "./repositories-question-usage";
import { questionIdOf } from "./question-id";

const QUESTION_ID = questionIdOf("019d6c17-1c08-7161-9358-fe4a116fb300");

describe("US-008/CA-43 and US-005/CA-44a - Question usage read from the quizzes and the answers of a question", () => {
    let quizLookup: QuizQuestionLookup;
    let gameLookup: QuestionAnswerLookup & ActiveGameQuestions;
    let usage: RepositoriesQuestionUsage;

    beforeEach(() => {
        quizLookup = { containsQuestion: vi.fn().mockReturnValue(false), isInHiddenQuiz: vi.fn().mockReturnValue(false) };
        gameLookup = { hasAnswerFor: vi.fn().mockReturnValue(false), isInActiveGame: vi.fn().mockReturnValue(false) };
        usage = new RepositoriesQuestionUsage(quizLookup, gameLookup);
    });

    it("should tell that a question held by a quiz is in a quiz, asking the quizzes about that question", () => {
        vi.mocked(quizLookup.containsQuestion).mockImplementation(id => id === QUESTION_ID);

        expect(usage.isInQuiz(QUESTION_ID)).toBe(true);
        expect(usage.isInQuiz(questionIdOf("019d6c17-1c08-7161-9358-fe4a116fb301"))).toBe(false);
    });

    it("should tell that a question with a recorded answer was played, asking the answers about that question", () => {
        vi.mocked(gameLookup.hasAnswerFor).mockImplementation(id => id === QUESTION_ID);

        expect(usage.wasPlayed(QUESTION_ID)).toBe(true);
        expect(usage.wasPlayed(questionIdOf("019d6c17-1c08-7161-9358-fe4a116fb301"))).toBe(false);
    });

    it("should tell that a question of a deleted quiz whose games are kept was played, though it has no answer, and is in no quiz", () => {
        vi.mocked(quizLookup.isInHiddenQuiz).mockImplementation(id => id === QUESTION_ID);

        expect([usage.wasPlayed(QUESTION_ID), usage.isInQuiz(QUESTION_ID)]).toEqual([true, false]);
        expect(usage.wasPlayed(questionIdOf("019d6c17-1c08-7161-9358-fe4a116fb301"))).toBe(false);
    });

    it("should tell that a question of the quiz of the active game is in it, asking the games about that question, and that it was not played for all that", () => {
        vi.mocked(gameLookup.isInActiveGame).mockImplementation(id => id === QUESTION_ID);

        expect([usage.isInActiveGame(QUESTION_ID), usage.wasPlayed(QUESTION_ID)]).toEqual([true, false]);
        expect(usage.isInActiveGame(questionIdOf("019d6c17-1c08-7161-9358-fe4a116fb301"))).toBe(false);
    });

    it("should not mix the two answers up", () => {
        vi.mocked(quizLookup.containsQuestion).mockReturnValue(true);

        expect(usage.wasPlayed(QUESTION_ID)).toBe(false);
    });
});
