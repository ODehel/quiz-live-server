import { beforeEach, describe, expect, it, vi } from "vitest";
import { Clock } from "../common/clock.interface";
import { UuidGenerator } from "../common/uuid-generator.interface";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { DefaultQuizService } from "./default-quiz-service";
import { QuizRepository } from "./quiz-repository.interface";
import { QuestionExistenceChecker } from "./question-existence-checker.interface";

const QUIZ_ID = "019d6cdd-30db-7437-ac57-5826c0695222";
const QUESTION_IDS = Array.from({ length: 10 }, (_, index) => `019d6c17-1c08-7161-9358-fe4a116fb3${String(index).padStart(2, "0")}`);

let clock: Clock;
let uuidGenerator: UuidGenerator;
let quizRepository: QuizRepository;
let questionExistenceChecker: QuestionExistenceChecker;
let service: DefaultQuizService;

beforeEach(() => {
    clock = { now: vi.fn().mockReturnValue(new Date("2026-11-28T10:00:00Z")) };
    uuidGenerator = { generate: vi.fn().mockReturnValue(QUIZ_ID) };
    quizRepository = { insert: vi.fn(), isNameTaken: vi.fn().mockReturnValue(false) };
    questionExistenceChecker = { exists: vi.fn().mockReturnValue(true) };
    service = new DefaultQuizService(clock, uuidGenerator, quizRepository, questionExistenceChecker, new UuidFormatValidator());
});

describe("US-008/CA-1, CA-9, CA-10 and CA-11 - DefaultQuizService.createQuiz(input)", () => {
    it("should return the created quiz with a generated id, the number of questions, the current date as creation date and no last update", () => {
        const created = service.createQuiz({ name: "Culture générale", question_ids: QUESTION_IDS });

        expect(created).toEqual({
            id: QUIZ_ID,
            name: "Culture générale",
            question_count: 10,
            created_at: "2026-11-28T10:00:00.000Z",
            last_updated_at: null
        });
    });
    it("should hand the quiz and its questions, in the order given, to the repository", () => {
        const reversed = [...QUESTION_IDS].reverse();

        service.createQuiz({ name: "Culture générale", question_ids: reversed });

        expect(quizRepository.insert).toHaveBeenCalledExactlyOnceWith({
            id: QUIZ_ID,
            name: "Culture générale",
            question_ids: reversed,
            created_at: "2026-11-28T10:00:00.000Z",
            last_updated_at: null
        });
    });
});

describe("US-008/CA-2 - DefaultQuizService.createQuiz(input) normalizes the name", () => {
    it("should trim the name and collapse its repeated blanks, in the returned quiz and in the stored one", () => {
        const created = service.createQuiz({ name: "  Mon   quiz  ", question_ids: QUESTION_IDS });

        expect(created.name).toBe("Mon quiz");
        expect(quizRepository.insert).toHaveBeenCalledWith(expect.objectContaining({ name: "Mon quiz" }));
    });
});
