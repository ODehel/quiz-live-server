import { describe, expect, it } from "vitest";
import { QuestionId, questionIdOf } from "./question-id";
import { QuestionRepository } from "./question-repository.interface";
import { QuestionUsage } from "./question-usage.interface";
import { QuestionAnswerLookup } from "./question-answer-lookup.interface";
import { QuizQuestionLookup } from "./quiz-question-lookup.interface";
import { SpeedQuestion } from "./speed-question.interface";
import { QuestionExistenceChecker } from "../quizzes/question-existence-checker.interface";
import { Quiz } from "../quizzes/quiz.interface";
import { quizIdOf } from "../quizzes/quiz-id";
import { QuizQuestionOrderLookup } from "../games/quiz-question-order-lookup.interface";

describe("QuestionId - the identifier of a question", () => {
    it("should be the very string it is made of, for the JSON, the SQL and the logs", () => {
        expect(questionIdOf("019d6cdd-0000-7000-8000-000000000003")).toBe("019d6cdd-0000-7000-8000-000000000003");
    });

    it("should not take a string that is not made a QuestionId (checked by tsc --noEmit)", () => {
        // @ts-expect-error a plain string is not a QuestionId: it is made one by questionIdOf only.
        const id: QuestionId = "019d6cdd-0000-7000-8000-000000000003";
        expect(id).toBe("019d6cdd-0000-7000-8000-000000000003");
    });

    it("should keep the question of the questions from taking a plain string (checked by tsc --noEmit)", () => {
        // @ts-expect-error a plain string is not a QuestionId: the id of a question is made by questionIdOf.
        const question: SpeedQuestion = { id: "019d6cdd-0000-7000-8000-000000000003", type: "SPEED", theme_id: "019d6cdd-0000-7000-8000-000000000001", title: "Quelle est la capitale de la France", correct_answer: "Paris", level: 3, time_limit: 30, points: 10, image_path: null, audio_path: null, created_at: "2026-12-16T10:00:00.000Z", last_updated_at: null };
        const asks = (repository: QuestionRepository) => {
            // @ts-expect-error a plain string is not a QuestionId: the repository reads a question by its QuestionId.
            repository.getById("019d6cdd-0000-7000-8000-000000000003");
            // @ts-expect-error a plain string is not a QuestionId: the repository deletes a question by its QuestionId.
            repository.delete("019d6cdd-0000-7000-8000-000000000003");
        };
        expect([question.id, asks]).toEqual(["019d6cdd-0000-7000-8000-000000000003", asks]);
    });

    it("should keep the ports on a question from taking a plain string (checked by tsc --noEmit)", () => {
        const asks = (usage: QuestionUsage, quizzes: QuizQuestionLookup, answers: QuestionAnswerLookup, existence: QuestionExistenceChecker) => {
            // @ts-expect-error a plain string is not a QuestionId: the quizzes of a question are asked by its QuestionId.
            usage.isInQuiz("019d6cdd-0000-7000-8000-000000000003");
            // @ts-expect-error a plain string is not a QuestionId: the answers of a question are asked by its QuestionId.
            usage.hasAnswers("019d6cdd-0000-7000-8000-000000000003");
            // @ts-expect-error a plain string is not a QuestionId: the quizzes holding a question are asked by its QuestionId.
            quizzes.containsQuestion("019d6cdd-0000-7000-8000-000000000003");
            // @ts-expect-error a plain string is not a QuestionId: the answers to a question are asked by its QuestionId.
            answers.hasAnswerFor("019d6cdd-0000-7000-8000-000000000003");
            // @ts-expect-error a plain string is not a QuestionId: the existence of a question is asked by its QuestionId.
            existence.exists("019d6cdd-0000-7000-8000-000000000003");
        };
        expect(asks).toBeTypeOf("function");
    });

    it("should keep the questions of a quiz from taking a plain string (checked by tsc --noEmit)", () => {
        // @ts-expect-error a plain string is not a QuestionId: the questions of a Quiz are made by questionIdOf.
        const quiz: Quiz = { id: quizIdOf("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c"), name: "Culture", question_ids: ["019d6cdd-0000-7000-8000-000000000003"], created_at: "2026-12-16T10:00:00.000Z", last_updated_at: null };
        const order: ReturnType<QuizQuestionOrderLookup["getById"]> = { question_ids: [questionIdOf("019d6cdd-0000-7000-8000-000000000003")] };
        // @ts-expect-error a plain string is not a QuestionId: the order of the questions of a quiz is read as QuestionIds.
        const plain: ReturnType<QuizQuestionOrderLookup["getById"]> = { question_ids: ["019d6cdd-0000-7000-8000-000000000003"] };
        expect([quiz.question_ids, order, plain]).toHaveLength(3);
    });
});
