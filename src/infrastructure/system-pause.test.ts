import { describe, expect, it } from "vitest";
import { SystemPause } from "./system-pause";

describe("SystemPause", () => {
    it("holds the caller for at least the delay given", () => {
        const before = performance.now();
        new SystemPause().for(50);
        expect(performance.now() - before).toBeGreaterThanOrEqual(49);
    });

    it("does not hold the caller much longer than the delay given", () => {
        const before = performance.now();
        new SystemPause().for(50);
        expect(performance.now() - before).toBeLessThan(250);
    });
});
