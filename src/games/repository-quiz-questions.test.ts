import { beforeEach, describe, expect, it, vi } from "vitest";
import { Question } from "../questions/question.interface";
import { QuestionRepository } from "../questions/question-repository.interface";
import { QuizRepository } from "../quizzes/quiz-repository.interface";
import { Quiz } from "../quizzes/quiz.interface";
import { RepositoryQuizQuestions } from "./repository-quiz-questions";

const QUIZ_ID = "019d6cdd-30db-7437-ac57-5826c0695222";
const QUESTION_IDS = ["019d6cdd-0000-7000-8000-000000000001", "019d6cdd-0000-7000-8000-000000000002", "019d6cdd-0000-7000-8000-000000000003"];

let quizRepository: QuizRepository;
let questionRepository: QuestionRepository;
let quizQuestions: RepositoryQuizQuestions;

beforeEach(() => {
    quizRepository = { getById: vi.fn() } as unknown as QuizRepository;
    questionRepository = { getById: vi.fn() } as unknown as QuestionRepository;
    quizQuestions = new RepositoryQuizQuestions(quizRepository, questionRepository);
});

describe("US-011/CA-5 - RepositoryQuizQuestions.questionAt(quizId, index) reads the question of the quiz at its place", () => {
    it("should return the title and the time limit of the question stored under the id at that place of the quiz", () => {
        vi.mocked(quizRepository.getById).mockImplementation(id => id === QUIZ_ID ? { id, question_ids: QUESTION_IDS } as Quiz : undefined);
        vi.mocked(questionRepository.getById).mockImplementation(id => ({ id, title: `Titre de ${id}`, time_limit: 25, type: "MCQ" }) as Question);

        expect(quizQuestions.questionAt(QUIZ_ID, 1)).toEqual({ title: `Titre de ${QUESTION_IDS[1]}`, time_limit: 25 });
    });
});
