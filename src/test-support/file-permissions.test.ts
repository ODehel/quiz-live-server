import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { filePermissionsSkipReason, restorePermissions } from "./file-permissions";

// The reasons to skip are reached on any machine: the platform and the account are stubbed, and the system calls that a
// machine without effective permissions would silently ignore are replaced by ones that ignore the chmod or the read.
const real = vi.hoisted(() => ({ chmodSync: undefined as unknown as typeof import("node:fs").chmodSync }));
vi.mock("node:fs", async importOriginal => {
    const actual = await importOriginal<typeof import("node:fs")>();
    real.chmodSync = actual.chmodSync;
    return { ...actual, chmodSync: vi.fn(actual.chmodSync), readFileSync: vi.fn(actual.readFileSync) };
});

// File permissions only act for a POSIX account that is not root: elsewhere these tests cannot prove anything.
// They are skipped, with the reason in the title, never silently green.
const PERMISSIONS_DO_NOT_ACT = process.platform === "win32" || process.getuid?.() === 0;
const SKIPPED_PERMISSIONS = " (skipped as root or on Windows, where file permissions have no effect)";

let workDirectory: string;
const chmodActual = (path: Parameters<typeof chmodSync>[0], mode: Parameters<typeof chmodSync>[1]): void => real.chmodSync(path, mode);

beforeEach(() => {
    workDirectory = mkdtempSync(join(tmpdir(), "quiz-file-permissions-"));
});

afterEach(() => {
    vi.mocked(chmodSync).mockReset();
    vi.mocked(readFileSync).mockReset();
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

function stubMachine(platform: NodeJS.Platform, uid: number): void {
    const platformBefore = Object.getOwnPropertyDescriptor(process, "platform") as PropertyDescriptor;
    const getuidBefore = Object.getOwnPropertyDescriptor(process, "getuid");
    Object.defineProperty(process, "platform", { value: platform, configurable: true });
    Object.defineProperty(process, "getuid", { value: () => uid, configurable: true });
    restoreMachine = () => {
        Object.defineProperty(process, "platform", platformBefore);
        if (getuidBefore === undefined) Reflect.deleteProperty(process, "getuid");
        else Object.defineProperty(process, "getuid", getuidBefore);
    };
}

let restoreMachine = (): void => { /* nothing stubbed yet */ };

afterEach(() => restoreMachine());

const NOT_ROOT = 1000;

// Decision #229 model: the mutants of this helper are killed here, not in the two tests that use it.
describe("filePermissionsSkipReason: the reason to skip, on any machine", () => {
    it("says Windows has no POSIX permissions", () => {
        stubMachine("win32", NOT_ROOT);

        expect(filePermissionsSkipReason()).toBe("Windows: POSIX file permissions do not apply");
    });

    it("says root ignores permissions", () => {
        stubMachine("linux", 0);

        expect(filePermissionsSkipReason()).toBe("running as root: file permissions have no effect");
    });

    it("says so when a chmod 000 file can still be read", () => {
        stubMachine("linux", NOT_ROOT);
        vi.mocked(chmodSync).mockImplementation((path, mode) => {
            if (mode !== 0o000) chmodActual(path, mode);
        });

        expect(filePermissionsSkipReason()).toBe("a chmod 000 file can still be read: file permissions have no effect here");
    });

    it("says so when a file can still be created in a chmod 555 directory, after a chmod 000 file that cannot be read", () => {
        stubMachine("linux", NOT_ROOT);
        vi.mocked(chmodSync).mockImplementation((path, mode) => {
            if (mode !== 0o555) chmodActual(path, mode);
        });
        vi.mocked(readFileSync).mockImplementation(() => { throw new Error("EACCES"); });

        expect(filePermissionsSkipReason()).toBe("a file can still be created in a chmod 555 directory: directory permissions have no effect here");
    });

    it("works in a folder of its own, with the prefix of the probe, and leaves nothing behind", () => {
        stubMachine("linux", NOT_ROOT);
        const temporary = mkdtempSync(join(workDirectory, "tmp-"));
        const tmpdirBefore = process.env.TMPDIR;
        process.env.TMPDIR = temporary;
        const touched: string[] = [];
        vi.mocked(chmodSync).mockImplementation((path, mode) => {
            touched.push(String(path));
            chmodActual(path, mode);
        });
        try {
            filePermissionsSkipReason();
        } finally {
            if (tmpdirBefore === undefined) delete process.env.TMPDIR;
            else process.env.TMPDIR = tmpdirBefore;
        }

        expect(touched.length).toBeGreaterThan(0);
        expect(touched.every(path => path.startsWith(join(temporary, "quiz-permission-probe-")))).toBe(true);
        expect(readdirSync(temporary)).toEqual([]);
    });
});
