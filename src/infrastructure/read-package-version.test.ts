import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readPackageVersion } from "./read-package-version";

describe("readPackageVersion", () => {
    let directory: string;
    let packageJsonPath: string;
    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), "quiz-hub-version-"));
        packageJsonPath = join(directory, "package.json");
    });
    afterEach(() => {
        rmSync(directory, { recursive: true, force: true });
    });
    it("answers the version field of the package.json file", () => {
        writeFileSync(packageJsonPath, JSON.stringify({ name: "quiz-live-server", version: "2.3.4-beta.1" }));
        expect(readPackageVersion(packageJsonPath)).toBe("2.3.4-beta.1");
    });
});
