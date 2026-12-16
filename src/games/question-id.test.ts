import { describe, expect, it } from "vitest";
import { QuestionId, questionIdOf } from "./question-id";

describe("QuestionId - the identifier of a question, as the pilot reads it", () => {
    it("should be the very string it is made of, for the JSON, the SQL and the logs", () => {
        expect(questionIdOf("019d6cdd-0000-7000-8000-000000000003")).toBe("019d6cdd-0000-7000-8000-000000000003");
    });

    it("should not take a string that is not made a QuestionId (checked by tsc --noEmit)", () => {
        // @ts-expect-error a plain string is not a QuestionId: it is made one by questionIdOf only.
        const id: QuestionId = "019d6cdd-0000-7000-8000-000000000003";
        expect(id).toBe("019d6cdd-0000-7000-8000-000000000003");
    });
});
