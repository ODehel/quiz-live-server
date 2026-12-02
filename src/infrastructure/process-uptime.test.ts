import { afterEach, describe, expect, it, vi } from "vitest";
import { ProcessUptime } from "./process-uptime";

describe("ProcessUptime", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });
    it("answers the seconds the process has been running, fraction included", () => {
        vi.spyOn(process, "uptime").mockReturnValue(41.6);
        expect(new ProcessUptime().seconds()).toBe(41.6);
    });
});
