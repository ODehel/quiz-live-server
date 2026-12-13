import { describe, expect, it } from "vitest";
import { namesOnceRenamed, renamesOf } from "./participant-renames";

const NOT_A_RENAME = "Participant must be an object with an order and a name.";
const BAD_ORDER = "Participant order must be an integer from 1 to 10.";
const BAD_NAME = "Participant name must be a string of 1 to 50 characters.";

describe("US-010 CA-37 to CA-40 and decision #224 point 7 - renamesOf(entries) judges each rule on the whole list, in the order of the decision", () => {
    it.each([
        ["an entry that is not an object, before a mistyped order", [{ order: 0, name: "Alice" }, "Bob"], NOT_A_RENAME],
        ["a mistyped order, before a bad name", [{ order: 1, name: "" }, { order: 11, name: "Bob" }], BAD_ORDER],
        ["a bad name, before a missing field", [{ order: 1 }, { order: 2, name: 7 }], BAD_NAME],
        ["a missing or extra field, before a repeated order", [{ order: 1, name: "Alice" }, { order: 1, name: "Bob", team: "red" }], NOT_A_RENAME],
        ["a repeated order", [{ order: 2, name: "Alice" }, { order: 2, name: "Bob" }], "Participant order 2 is not unique."]
    ])("should refuse %s", (_, entries, message) => {
        expect(() => renamesOf(entries)).toThrow(message);
    });
    it("should give the renames, each an order and a name, in the order given", () => {
        expect(renamesOf([{ order: 3, name: "Carol" }, { order: 1, name: "Alice" }])).toEqual([{ order: 3, name: "Carol" }, { order: 1, name: "Alice" }]);
    });
});

describe("US-010 CA-40 and decision #224 point 4 - namesOnceRenamed(participants, renamed) gives the final list on which the names are unique", () => {
    it("should keep the order of the game, then add the orders the game does not have in the order given", () => {
        const participants = [{ order: 1, name: "Alice" }, { order: 2, name: "Bob" }];

        expect(namesOnceRenamed(participants, [{ order: 5, name: "Eve" }, { order: 2, name: "Bea" }, { order: 4, name: "Dan" }])).toEqual(["Alice", "Bea", "Eve", "Dan"]);
    });
});
