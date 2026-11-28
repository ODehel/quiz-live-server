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
    it("should put each count at its level and type and add them up in the total", () => {
        const summary = buildQuestionSummary([
            { level: 3, type: "MCQ", count: 2 },
            { level: 3, type: "SPEED", count: 1 },
            { level: 5, type: "SPEED", count: 4 }
        ]);

        expect(summary).toEqual({
            total: 7,
            by_level: { ...NO_QUESTION_AT_ANY_LEVEL, "3": { MCQ: 2, SPEED: 1 }, "5": { MCQ: 0, SPEED: 4 } }
        });
    });
});
