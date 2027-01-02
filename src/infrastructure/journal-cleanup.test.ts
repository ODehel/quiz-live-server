import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { JournalCleanup } from "./journal-cleanup";

// US-022 CA-13, CA-29, CA-30 and CA-31: the journals that are older than 30 days go at startup.
const NOW = new Date("2027-02-01T12:00:00.000Z");
const DAY_MS = 86_400_000;

describe("JournalCleanup", () => {
    let directory: string;
    let done: number[];
    let failed: { file: string, error: string }[];
    let removed: string[];

    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), "quiz-cleanup-"));
        done = [];
        failed = [];
        removed = [];
    });

    afterEach(() => {
        rmSync(directory, { recursive: true, force: true });
    });

    function cleanup(remove?: (path: string) => void, lastWrite?: (path: string) => number): JournalCleanup {
        return new JournalCleanup({ now: () => NOW }, { done: count => done.push(count), failed: (file, error) => failed.push({ file, error }) }, remove, lastWrite);
    }

    function fileWrittenDaysAgo(name: string, days: number, extraMs = 0): void {
        writeFileSync(join(directory, name), "{}\n");
        const written = new Date(NOW.getTime() - days * DAY_MS - extraMs);
        utimesSync(join(directory, name), written, written);
    }

    it("CA-13 deletes the journals whose last write is more than 30 days old, and keeps the others", () => {
        fileWrittenDaysAgo("hub-2026-12-01T19-00-00Z.log", 62);
        fileWrittenDaysAgo("hub-2026-12-30T19-00-00Z.log", 33);
        fileWrittenDaysAgo("hub-2027-01-20T19-00-00Z.log", 12);
        fileWrittenDaysAgo("hub-2027-02-01T11-00-00Z.log", 0);
        cleanup().run(directory);
        expect(readdirSync(directory).sort()).toEqual(["hub-2027-01-20T19-00-00Z.log", "hub-2027-02-01T11-00-00Z.log"]);
    });

    it("CA-13 keeps a journal whose last write is exactly 30 days old, and deletes one that is a second older", () => {
        fileWrittenDaysAgo("hub-2027-01-02T12-00-00Z.log", 30);
        fileWrittenDaysAgo("hub-2027-01-02T11-59-59Z.log", 30, 1000);
        cleanup().run(directory);
        expect(readdirSync(directory)).toEqual(["hub-2027-01-02T12-00-00Z.log"]);
    });

    it("CA-13 judges a journal by its last write, not by the date in its name", () => {
        fileWrittenDaysAgo("hub-2026-01-01T00-00-00Z.log", 1);
        cleanup().run(directory);
        expect(readdirSync(directory)).toEqual(["hub-2026-01-01T00-00-00Z.log"]);
    });

    it("CA-13 leaves alone every file that is not a journal of the hub, however old", () => {
        fileWrittenDaysAgo("notes.txt", 90);
        fileWrittenDaysAgo("hub-2026-01-01T00-00-00Z.log.bak", 90);
        fileWrittenDaysAgo("other-2026-01-01T00-00-00Z.log", 90);
        fileWrittenDaysAgo("hub-.log", 90);
        mkdirSync(join(directory, "hub-2026-01-01T00-00-00Z-dir.log"));
        const longAgo = new Date(NOW.getTime() - 90 * DAY_MS);
        utimesSync(join(directory, "hub-2026-01-01T00-00-00Z-dir.log"), longAgo, longAgo);
        cleanup().run(directory);
        expect(readdirSync(directory).sort()).toEqual(["hub-.log", "hub-2026-01-01T00-00-00Z-dir.log", "hub-2026-01-01T00-00-00Z.log.bak", "notes.txt", "other-2026-01-01T00-00-00Z.log"]);
    });

    it("CA-29 says how many journals it deleted", () => {
        fileWrittenDaysAgo("hub-2026-12-01T19-00-00Z.log", 62);
        fileWrittenDaysAgo("hub-2026-12-02T19-00-00Z.log", 61);
        fileWrittenDaysAgo("hub-2027-01-20T19-00-00Z.log", 12);
        cleanup().run(directory);
        expect(done).toEqual([2]);
        expect(failed).toEqual([]);
    });

    it("CA-30 says 0 when no journal is old, and when the directory holds nothing", () => {
        fileWrittenDaysAgo("hub-2027-01-20T19-00-00Z.log", 12);
        cleanup().run(directory);
        rmSync(join(directory, "hub-2027-01-20T19-00-00Z.log"));
        cleanup().run(directory);
        expect(done).toEqual([0, 0]);
    });

    it("CA-30 says 0 when the directory does not exist", () => {
        const read: string[] = [];
        cleanup(undefined, path => { read.push(path); return statSync(path).mtimeMs; }).run(join(directory, "missing"));
        expect(read).toEqual([]);
        expect(done).toEqual([0]);
        expect(failed).toEqual([]);
    });

    it("CA-30 says 0 when the directory cannot be read because it is a file", () => {
        writeFileSync(join(directory, "logs"), "not a directory");
        cleanup().run(join(directory, "logs"));
        expect(done).toEqual([0]);
    });

    it("CA-31 goes on with the other journals when one cannot be deleted, and does not count it", () => {
        fileWrittenDaysAgo("hub-2026-12-01T19-00-00Z.log", 62);
        fileWrittenDaysAgo("hub-2026-12-02T19-00-00Z.log", 61);
        fileWrittenDaysAgo("hub-2026-12-03T19-00-00Z.log", 60);
        cleanup(path => {
            if (path.endsWith("hub-2026-12-02T19-00-00Z.log")) throw new Error("EPERM: operation not permitted");
            removed.push(path);
            rmSync(path);
        }).run(directory);
        expect(removed.map(path => path.slice(directory.length + 1)).sort()).toEqual(["hub-2026-12-01T19-00-00Z.log", "hub-2026-12-03T19-00-00Z.log"]);
        expect(failed).toEqual([{ file: "hub-2026-12-02T19-00-00Z.log", error: "EPERM: operation not permitted" }]);
        expect(done).toEqual([2]);
    });

    it("CA-31 goes on when a journal vanishes between the listing and the reading of its date, and says nothing of it", () => {
        fileWrittenDaysAgo("hub-2026-12-01T19-00-00Z.log", 62);
        fileWrittenDaysAgo("hub-2026-12-02T19-00-00Z.log", 61);
        cleanup(undefined, path => {
            if (path.endsWith("hub-2026-12-01T19-00-00Z.log")) throw new Error("ENOENT: no such file");
            return statSync(path).mtimeMs;
        }).run(directory);
        expect(readdirSync(directory)).toEqual(["hub-2026-12-01T19-00-00Z.log"]);
        expect(done).toEqual([1]);
        expect(failed).toEqual([]);
    });

    it("CA-31 gives the cause as text when what was thrown is not an Error", () => {
        fileWrittenDaysAgo("hub-2026-12-01T19-00-00Z.log", 62);
        const refusal: unknown = "locked";
        cleanup(() => { throw refusal; }).run(directory);
        expect(failed).toEqual([{ file: "hub-2026-12-01T19-00-00Z.log", error: "locked" }]);
        expect(done).toEqual([0]);
    });
});
