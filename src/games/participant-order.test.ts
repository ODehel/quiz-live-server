import { describe, expect, it } from "vitest";
import { ParticipantOrder, participantOrderOf } from "./participant-order";

describe("ParticipantOrder - the order of a participant, as the pilot reads it", () => {
    it("should be the very number it is made of, for the JSON, the SQL and the logs", () => {
        expect(participantOrderOf(3)).toBe(3);
    });

    it("should not take a number that is not made a ParticipantOrder (checked by tsc --noEmit)", () => {
        // @ts-expect-error a plain number is not a ParticipantOrder: it is made one by participantOrderOf only.
        const order: ParticipantOrder = 3;
        expect(order).toBe(3);
    });
});
