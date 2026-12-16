import { describe, expect, it } from "vitest";
import { QuizId, quizIdOf } from "./quiz-id";

describe("QuizId - the identifier of a quiz, as the pilot reads it", () => {
    it("should be the very string it is made of, for the JSON, the SQL and the logs", () => {
        expect(quizIdOf("019d6cdd-0000-7000-8000-000000000003")).toBe("019d6cdd-0000-7000-8000-000000000003");
    });

    it("should not take a string that is not made a QuizId (checked by tsc --noEmit)", () => {
        // @ts-expect-error a plain string is not a QuizId: it is made one by quizIdOf only.
        const id: QuizId = "019d6cdd-0000-7000-8000-000000000003";
        expect(id).toBe("019d6cdd-0000-7000-8000-000000000003");
    });
});
