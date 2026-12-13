import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { filePermissionsSkipReason, restorePermissions } from "./file-permissions";

// File permissions only act for a POSIX account that is not root: elsewhere these tests cannot prove anything.
// They are skipped, with the reason in the title, never silently green.
const PERMISSIONS_DO_NOT_ACT = process.platform === "win32" || process.getuid?.() === 0;
const SKIPPED_PERMISSIONS = " (skipped as root or on Windows, where file permissions have no effect)";

let workDirectory: string;

beforeEach(() => {
    workDirectory = mkdtempSync(join(tmpdir(), "quiz-file-permissions-"));
});

afterEach(() => {
    restorePermissions(workDirectory);
    rmSync(workDirectory, { recursive: true, force: true });
});

// The helper shared by the tests of the real hub and of the seed is itself proved here: those tests only mean something
// if the probe tells the truth about the machine and if the permissions they remove are given back before the cleanup.
describe("filePermissionsSkipReason: no reason to skip where file permissions act", () => {
    it.skipIf(PERMISSIONS_DO_NOT_ACT)("gives no reason on a POSIX account that is not root" + SKIPPED_PERMISSIONS, () => {
        expect(filePermissionsSkipReason()).toBeUndefined();
    });
});

describe("restorePermissions: gives the access back", () => {
    it.skipIf(PERMISSIONS_DO_NOT_ACT)("makes a chmod 000 file readable and writable again" + SKIPPED_PERMISSIONS, () => {
        const file = join(workDirectory, "file");
        writeFileSync(file, "kept");
        chmodSync(file, 0o000);

        restorePermissions(file);

        expect(readFileSync(file, "utf8")).toBe("kept");
        writeFileSync(file, "rewritten");
    });

    it.skipIf(PERMISSIONS_DO_NOT_ACT)("makes a chmod 555 directory writable again, and the chmod 000 files and directories it holds" + SKIPPED_PERMISSIONS, () => {
        const folder = join(workDirectory, "folder");
        const nested = join(folder, "nested");
        mkdirSync(nested, { recursive: true });
        const file = join(nested, "file");
        writeFileSync(file, "kept");
        chmodSync(file, 0o000);
        chmodSync(nested, 0o555);
        chmodSync(folder, 0o555);

        restorePermissions(folder);

        writeFileSync(join(folder, "created"), "x");
        writeFileSync(join(nested, "created"), "x");
        expect(readFileSync(file, "utf8")).toBe("kept");
    });

    it("does not throw on a path that is gone", () => {
        expect(() => restorePermissions(join(workDirectory, "absent"))).not.toThrow();
    });
});
