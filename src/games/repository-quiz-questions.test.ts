import { beforeEach, describe, expect, it, vi } from "vitest";
import { NotFoundError } from "../common/not-found-error";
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
    it("should return the id, the title, the time limit, the choices, the correct answer and the points of the question stored under the id at that place of the quiz", () => {
        vi.mocked(quizRepository.getById).mockImplementation(id => id === QUIZ_ID ? { id, question_ids: QUESTION_IDS } as Quiz : undefined);
        vi.mocked(questionRepository.getById).mockImplementation(id => ({
            id, title: `Titre de ${id}`, time_limit: 25, type: "MCQ", choices: ["Paris", "Lyon", "Marseille", "Toulouse"], correct_answer: "Lyon", points: 15
        }) as Question);

        expect(quizQuestions.questionAt(QUIZ_ID, 1)).toEqual({
            id: QUESTION_IDS[1], type: "MCQ", title: `Titre de ${QUESTION_IDS[1]}`, time_limit: 25, choices: ["Paris", "Lyon", "Marseille", "Toulouse"], correct_answer: "Lyon", points: 15
        });
    });
});

describe("US-016/CA-41, CA-42 and CA-47 - RepositoryQuizQuestions.questionAt(quizId, index) tells the media of the question", () => {
    it.each([
        ["an image and a sound", "/uploads/questions/q-image.jpg", "/uploads/questions/q-audio.wav"],
        ["no media", null, null]
    ])("should return the paths stored of a question that has %s", (_case, imagePath, audioPath) => {
        vi.mocked(quizRepository.getById).mockReturnValue({ question_ids: QUESTION_IDS } as Quiz);
        vi.mocked(questionRepository.getById).mockReturnValue({ title: "Titre", time_limit: 25, type: "SPEED", image_path: imagePath, audio_path: audioPath } as Question);

        expect(quizQuestions.questionAt(QUIZ_ID, 0)).toMatchObject({ image_path: imagePath, audio_path: audioPath });
    });
});

describe("US-011/CA-10 - RepositoryQuizQuestions.questionAt(quizId, index) of a question that has no propositions", () => {
    it("should return no choices for a SPEED question", () => {
        vi.mocked(quizRepository.getById).mockReturnValue({ question_ids: QUESTION_IDS } as Quiz);
        vi.mocked(questionRepository.getById).mockReturnValue({ title: "Titre", time_limit: 25, type: "SPEED" } as Question);

        expect(quizQuestions.questionAt(QUIZ_ID, 0).choices).toEqual([]);
    });
});

describe("US-012/CA-4 - RepositoryQuizQuestions.questionAt(quizId, index) tells the type of the question", () => {
    it("should return the SPEED type of a SPEED question", () => {
        vi.mocked(quizRepository.getById).mockReturnValue({ question_ids: QUESTION_IDS } as Quiz);
        vi.mocked(questionRepository.getById).mockReturnValue({ title: "Titre", time_limit: 25, type: "SPEED" } as Question);

        expect(quizQuestions.questionAt(QUIZ_ID, 0).type).toBe("SPEED");
    });
});

describe("US-011/CA-8 - RepositoryQuizQuestions.questionAt(quizId, index) has no question to give", () => {
    // CA-8 (NO_MORE_QUESTIONS) is told by the pilot, from hasQuestionAt, before it reads a question: no path reaches these cases, the adapter refuses to invent a question.
    it.each([
        ["the quiz is unknown", undefined, 0],
        ["the index is past the last question of the quiz", { question_ids: QUESTION_IDS }, 3]
    ])("should throw NotFoundError when %s", (_case, quiz, index) => {
        vi.mocked(quizRepository.getById).mockReturnValue(quiz as Quiz | undefined);
        vi.mocked(questionRepository.getById).mockReturnValue({ title: "Titre", time_limit: 25, type: "MCQ" } as Question);

        expect(() => quizQuestions.questionAt(QUIZ_ID, index)).toThrow(NotFoundError);
    });
    it("should throw NotFoundError when the quiz lists a question that is not stored", () => {
        vi.mocked(quizRepository.getById).mockReturnValue({ question_ids: QUESTION_IDS } as Quiz);
        vi.mocked(questionRepository.getById).mockReturnValue(undefined);

        expect(() => quizQuestions.questionAt(QUIZ_ID, 0)).toThrow(NotFoundError);
    });
});

describe("US-011/CA-30 and CA-31 - RepositoryQuizQuestions.hasQuestionAt(quizId, index) says whether the quiz has a question at that place", () => {
    it.each([
        ["the first place", 0, true],
        ["the last place", 2, true],
        ["the place after the last one", 3, false]
    ])("should say %s of a quiz of three questions is %s", (_place, index, expected) => {
        vi.mocked(quizRepository.getById).mockReturnValue({ question_ids: QUESTION_IDS } as Quiz);

        expect(quizQuestions.hasQuestionAt(QUIZ_ID, index)).toBe(expected);
        expect(questionRepository.getById).not.toHaveBeenCalled();
    });
    it("should say there is none when the quiz is unknown", () => {
        vi.mocked(quizRepository.getById).mockReturnValue(undefined);

        expect(quizQuestions.hasQuestionAt(QUIZ_ID, 0)).toBe(false);
    });
});
