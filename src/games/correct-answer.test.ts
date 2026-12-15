import { describe, expect, it } from "vitest";
import { isCorrectMcqAnswer, isCorrectSpeedAnswer } from "./correct-answer";

describe("US-011 CA-25, US-012 CA-31 and US-019 CA-35 - the rule of a correct answer of a question_result, at the correction and at the replay", () => {
    it.each([
        ["the letter of the right proposition", "B", "B", true],
        ["another letter", "A", "B", false],
        ["no answer given (null, as it is saved)", null, "B", false],
        ["no answer given (undefined, as it is in memory)", undefined, "B", false],
        ["no right proposition, whatever the answer", "A", undefined, false],
        ["no answer and no right proposition", undefined, undefined, false],
        ["null and no right proposition", null, undefined, false]
    ] as const)("should judge an MCQ: %s", (_case, answer, correctAnswer, expected) => {
        expect(isCorrectMcqAnswer(answer, correctAnswer)).toBe(expected);
    });

    it.each([
        ["the winner", { kind: "speed_win" }, true],
        ["no answer recorded", { kind: "none" }, false],
        ["a letter", { kind: "letter", letter: "A" }, false]
    ] as const)("should judge a SPEED question: %s", (_case, answer, expected) => {
        expect(isCorrectSpeedAnswer(answer)).toBe(expected);
    });
});
