import { describe, expect, it } from "vitest";
import { QuestionResultId, questionResultIdOf } from "./question-result-id";

describe("QuestionResultId - the identifier of a question result, as the pilot saves it", () => {
    it("should be the very string it is made of, for the JSON, the SQL and the logs", () => {
        expect(questionResultIdOf("019d6cdd-0000-7000-8000-000000000004")).toBe("019d6cdd-0000-7000-8000-000000000004");
    });

    it("should not take a string that is not made a QuestionResultId (checked by tsc --noEmit)", () => {
        // @ts-expect-error a plain string is not a QuestionResultId: it is made one by questionResultIdOf only.
        const id: QuestionResultId = "019d6cdd-0000-7000-8000-000000000004";
        expect(id).toBe("019d6cdd-0000-7000-8000-000000000004");
    });
});
