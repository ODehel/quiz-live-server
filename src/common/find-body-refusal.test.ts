import { describe, expect, it } from "vitest";
import { BodyField, findBodyRefusal } from "./find-body-refusal";

const FIELDS: BodyField[] = [
    { name: "title", expected: "a string", accepts: value => typeof value === "string" },
    { name: "tags", expected: "an array", accepts: Array.isArray }
];

const refusalOf = (body: unknown) => findBodyRefusal(body, "Card", FIELDS);

describe("findBodyRefusal(body, label, fields)", () => {
    it("should find nothing to refuse in an object that holds exactly the fields, well typed", () => {
        expect(refusalOf({ title: "A", tags: [] })).toBeUndefined();
    });
    it.each([null, [], ["title"], "title", 42, true, undefined])("should refuse %j, which is not an object, with INVALID_BODY", (body) => {
        expect(refusalOf(body)).toEqual({ status: 400, error: "INVALID_BODY", message: "Request body must be a JSON object." });
    });
    it("should refuse a field that is not of the expected type, naming the field and the type", () => {
        expect(refusalOf({ title: 42, tags: [] })).toEqual({ status: 400, error: "VALIDATION_ERROR", message: "Card title must be a string." });
        expect(refusalOf({ title: "A", tags: "x" })).toEqual({ status: 400, error: "VALIDATION_ERROR", message: "Card tags must be an array." });
    });
    it("should judge the mistyped fields in the order of the fields, before a missing field and an unknown one", () => {
        expect(refusalOf({ title: 42, tags: "x" })?.message).toBe("Card title must be a string.");
        expect(refusalOf({ tags: "x" })?.message).toBe("Card tags must be an array.");
        expect(refusalOf({ title: 42, extra: 1 })?.message).toBe("Card title must be a string.");
    });
    it.each([{}, { title: null }, { tags: [] }, { title: null, tags: [] }])("should refuse %j for its missing or null title", (body) => {
        expect(refusalOf(body)).toEqual({ status: 400, error: "VALIDATION_ERROR", message: "Card title is required." });
    });
    it.each([{ title: "A" }, { title: "A", tags: null }])("should refuse %j for its missing or null tags", (body) => {
        expect(refusalOf(body)).toEqual({ status: 400, error: "VALIDATION_ERROR", message: "Card tags is required." });
    });
    it("should judge a missing field before an unknown one", () => {
        expect(refusalOf({ title: "A", extra: 1 })?.message).toBe("Card tags is required.");
    });
    it("should name every unknown field, in the order of the body, with UNKNOWN_FIELDS", () => {
        expect(refusalOf({ zeta: 1, title: "A", tags: [], alpha: 2 })).toEqual({ status: 400, error: "UNKNOWN_FIELDS", message: "Unknown field(s): zeta, alpha." });
    });
    it("should not find an optional field missing, null included, and still judge its type and the unknown fields", () => {
        const optional: BodyField[] = [{ name: "title", expected: "a string", accepts: value => typeof value === "string", optional: true }];

        expect(findBodyRefusal({}, "Card", optional)).toBeUndefined();
        expect(findBodyRefusal({ title: null }, "Card", optional)).toBeUndefined();
        expect(findBodyRefusal({ title: 42 }, "Card", optional)?.message).toBe("Card title must be a string.");
        expect(findBodyRefusal({ extra: 1 }, "Card", optional)?.message).toBe("Unknown field(s): extra.");
    });
});
