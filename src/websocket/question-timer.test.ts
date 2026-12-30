import { describe, expect, it, vi } from "vitest";
import { QuestionTimer } from "./question-timer";

describe("QuestionTimer - the timer of the question open now", () => {
    it("should cancel the timer started", () => {
        const timer = new QuestionTimer();
        const started = { cancel: vi.fn() };
        timer.start(started);

        timer.cancel();

        expect(started.cancel).toHaveBeenCalledTimes(1);
    });

    it("should cancel only the latest timer started: the one before it has ended or was cancelled", () => {
        const timer = new QuestionTimer();
        const former = { cancel: vi.fn() };
        const latest = { cancel: vi.fn() };
        timer.start(former);
        timer.start(latest);

        timer.cancel();

        expect(former.cancel).not.toHaveBeenCalled();
        expect(latest.cancel).toHaveBeenCalledTimes(1);
    });

    it("should do nothing when no timer was started", () => {
        expect(() => new QuestionTimer().cancel()).not.toThrow();
    });
});
