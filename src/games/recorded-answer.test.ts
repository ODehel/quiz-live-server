import { describe, expect, it } from "vitest";
import { letterOf, recordedAnswerOf } from "./recorded-answer";

describe("US-012 CA-27 and US-013 CA-6 - the answer recorded for a participant on a question: a letter, the win of a SPEED question or none", () => {
    it.each([
        ["a letter", "B", { kind: "letter", letter: "B" }],
        ["no answer", null, { kind: "none" }]
    ] as const)("should record the answer given to an MCQ: %s", (_case, given, expected) => {
        expect(recordedAnswerOf(given)).toEqual(expected);
    });

    it.each([
        ["a letter", { kind: "letter", letter: "C" }, "C"],
        ["the win of a SPEED question", { kind: "speed_win" }, null],
        ["no answer", { kind: "none" }, null]
    ] as const)("should read the letter of the answer recorded: %s", (_case, recorded, expected) => {
        expect(letterOf(recorded)).toBe(expected);
    });
});
