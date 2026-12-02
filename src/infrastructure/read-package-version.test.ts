import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readPackageVersion } from "./read-package-version";

describe("readPackageVersion", () => {
    let directory: string;
    let packageJsonPath: string;
    let logger: { warn: (message: string) => void };
    beforeEach(() => {
        logger = { warn: vi.fn() };
        directory = mkdtempSync(join(tmpdir(), "quiz-hub-version-"));
        packageJsonPath = join(directory, "package.json");
    });
    afterEach(() => {
        rmSync(directory, { recursive: true, force: true });
    });
    it("answers the version field of the package.json file", () => {
        writeFileSync(packageJsonPath, JSON.stringify({ name: "quiz-live-server", version: "2.3.4-beta.1" }));
        expect(readPackageVersion(packageJsonPath, logger)).toBe("2.3.4-beta.1");
        expect(logger.warn).not.toHaveBeenCalled();
    });
    it("answers unknown and warns, without throwing, when the package.json file is absent", () => {
        expect(readPackageVersion(packageJsonPath, logger)).toBe("unknown");
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(`Unable to read the version from ${packageJsonPath}: the health check reports "unknown".`);
    });
    it.each([
        ["malformed JSON", "{bad"],
        ["an empty file", ""],
        ["JSON null", "null"],
        ["a JSON object without a version field", "{}"],
        ["a JSON array", "[]"],
        ["a JSON object whose version is not a string", JSON.stringify({ version: 42 })]
    ])("answers unknown and warns, without throwing, when the package.json file is %s", (_case, content) => {
        writeFileSync(packageJsonPath, content);
        expect(readPackageVersion(packageJsonPath, logger)).toBe("unknown");
        expect(logger.warn).toHaveBeenCalledTimes(1);
    });
});
