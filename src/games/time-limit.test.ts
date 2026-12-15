import { describe, expect, it } from "vitest";
import { TimeLimit } from "./time-limit";

describe("TimeLimit - the time limit of a question, given in seconds and read in seconds or in milliseconds", () => {
    it.each([
        [5, 5_000],
        [30, 30_000],
        [60, 60_000]
    ])("should read %i seconds as %i milliseconds", (seconds, milliseconds) => {
        expect(TimeLimit.ofSeconds(seconds).milliseconds).toBe(milliseconds);
    });

    it.each([5, 30, 60])("should read %i seconds as the same seconds", (seconds) => {
        expect(TimeLimit.ofSeconds(seconds).seconds).toBe(seconds);
    });
});
