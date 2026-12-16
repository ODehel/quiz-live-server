import { beforeEach, describe, expect, it, vi } from "vitest";
import { QuestionRepository } from "../questions/question-repository.interface";
import { Question } from "../questions/question.interface";
import { QuestionRepositoryExistenceChecker } from "./question-repository-existence-checker";
import { questionIdOf } from "../questions/question-id";

describe("US-008/CA-8 - Question existence checked against the question repository", () => {
    let questionRepository: QuestionRepository;
    let checker: QuestionRepositoryExistenceChecker;

    beforeEach(() => {
        questionRepository = { getById: vi.fn() } as unknown as QuestionRepository;
        checker = new QuestionRepositoryExistenceChecker(questionRepository);
    });

    it("tells that a question found by the repository exists", () => {
        const knownQuestion = { id: "019d6c17-1c08-7161-9358-fe4a116fb300", type: "SPEED" } as Question;
        vi.mocked(questionRepository.getById).mockImplementation(id => id === knownQuestion.id ? knownQuestion : undefined);

        expect(checker.exists(knownQuestion.id)).toBe(true);
    });
    it("tells that a question unknown to the repository does not exist", () => {
        vi.mocked(questionRepository.getById).mockReturnValue(undefined);

        expect(checker.exists(questionIdOf("019d6c17-1c08-7161-9358-fe4a116fb300"))).toBe(false);
    });
});
