import { describe, expect, it } from "vitest";
import { isParticipant } from "./participant-rules";

describe("US-010 CA-37 and decision #224 point 3 - isParticipant(entry), called alone, checks the type it asserts", () => {
    it.each([
        ["an order that is not an integer", { order: 1.5, name: "Alice" }],
        ["an order that is a string", { order: "1", name: "Alice" }],
        ["a name that is not a string", { order: 1, name: 42 }]
    ])("should refuse %s", (_, entry) => {
        expect(isParticipant(entry)).toBe(false);
    });
});

describe("US-010 CA-37 and decision #224 point 3 - isParticipant(entry) is an order and a name of a participant, nothing else", () => {
    it("should accept an order and a name of a participant", () => {
        expect(isParticipant({ order: 10, name: "Alice" })).toBe(true);
    });
    it.each([
        ["a third field", { order: 1, name: "Alice", team: "red" }],
        ["a missing name", { order: 1, nickname: "Alice" }],
        ["a null order", { order: null, name: "Alice" }]
    ])("should refuse %s", (_, entry) => {
        expect(isParticipant(entry)).toBe(false);
    });
});
