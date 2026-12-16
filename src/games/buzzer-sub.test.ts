import { describe, expect, it } from "vitest";
import { BuzzerSub, buzzerSubOf } from "./buzzer-sub";

describe("BuzzerSub - the subject of a buzzer, as the pilot reads it", () => {
    it("should be the very string it is made of, for the JSON, the SQL and the logs", () => {
        expect(buzzerSubOf("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c")).toBe("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c");
    });

    it("should not take a string that is not made a BuzzerSub (checked by tsc --noEmit)", () => {
        // @ts-expect-error a plain string is not a BuzzerSub: it is made one by buzzerSubOf only.
        const sub: BuzzerSub = "0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c";
        expect(sub).toBe("0190f2a0-7b5c-7d3e-9a1b-2c3d4e5f6a7c");
    });
});
