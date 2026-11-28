import { describe, expect, it } from "vitest";
import { buildQuestionSummary } from "./question-summary";

const NO_QUESTION_AT_ANY_LEVEL = {
    "1": { MCQ: 0, SPEED: 0 },
    "2": { MCQ: 0, SPEED: 0 },
    "3": { MCQ: 0, SPEED: 0 },
    "4": { MCQ: 0, SPEED: 0 },
    "5": { MCQ: 0, SPEED: 0 }
};

describe("US-008/CA-19 - buildQuestionSummary(counts)", () => {
    it("should count no question at the five levels, for both types, when there is no count", () => {
        expect(buildQuestionSummary([])).toEqual({ total: 0, by_level: NO_QUESTION_AT_ANY_LEVEL });
    });
});
