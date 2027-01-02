import { chmodSync, closeSync, fstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { filePermissionsSkipReason, restorePermissions } from "../test-support/file-permissions";
import { JournalDestination } from "./journal-destination";

// US-022 CA-11, CA-12 and CA-14: where the lines of the journal go, the console and the file of this start.
const PERMISSIONS_SKIP = filePermissionsSkipReason();
const STARTED_AT = new Date("2027-01-02T19:15:03.456Z");

describe("JournalDestination", () => {
    let directory: string;
    let console: string[];
    let failures: string[];

    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), "quiz-journal-"));
        console = [];
        failures = [];
    });

    afterEach(() => {
        restorePermissions(directory);
        rmSync(directory, { recursive: true, force: true });
    });

    function destination(): JournalDestination {
        const journal = new JournalDestination({ now: () => STARTED_AT }, { write: (line: string) => { console.push(line); } });
        journal.onFailure(cause => failures.push(cause));
        return journal;
    }

    const logs = () => join(directory, "logs");
    const file = () => join(logs(), "hub-2027-01-02T19-15-03Z.log");

    it("CA-11 writes to the console the lines it is given, before and after the file is opened", () => {
        const journal = destination();
        journal.write("first\n");
        journal.open(logs());
        journal.write("second\n");
        expect(console).toEqual(["first\n", "second\n"]);
    });

    it("CA-11 names the file after the UTC time of the start, without the colons that Windows forbids", () => {
        const journal = destination();
        journal.open(logs());
        expect(readdirSync(logs())).toEqual(["hub-2027-01-02T19-15-03Z.log"]);
    });

    it("CA-11 gives the file the lines written before it was opened, then those that follow, in order", () => {
        const journal = destination();
        journal.write("before 1\n");
        journal.write("before 2\n");
        journal.open(logs());
        journal.write("after\n");
        expect(readFileSync(file(), "utf8")).toBe("before 1\nbefore 2\nafter\n");
    });

    it("CA-11 has the line in the file as soon as it is written, for a hub that stops at once", () => {
        const journal = destination();
        journal.open(logs());
        journal.write("one\n");
        expect(readFileSync(file(), "utf8")).toBe("one\n");
    });

    it("CA-11 writes no file while it is not opened", () => {
        const journal = destination();
        journal.write("nothing yet\n");
        expect(readdirSync(directory)).toEqual([]);
    });

    it("CA-12 creates the directory when it does not exist, and keeps a file already in it", () => {
        mkdirSync(logs());
        writeFileSync(join(logs(), "hub-2020-01-01T00-00-00Z.log"), "old\n");
        const journal = destination();
        journal.open(logs());
        expect(readdirSync(logs()).sort()).toEqual(["hub-2020-01-01T00-00-00Z.log", "hub-2027-01-02T19-15-03Z.log"]);
        expect(readFileSync(join(logs(), "hub-2020-01-01T00-00-00Z.log"), "utf8")).toBe("old\n");
    });

    it("CA-14 reports once the cause when `logs` is a file, and goes on writing to the console", () => {
        writeFileSync(logs(), "not a directory");
        const journal = destination();
        journal.write("before\n");
        journal.open(logs());
        journal.write("after\n");
        journal.write("again\n");
        expect(failures).toHaveLength(1);
        expect(failures[0]).toMatch(/EEXIST|ENOTDIR/);
        expect(console).toEqual(["before\n", "after\n", "again\n"]);
        expect(readdirSync(directory)).toEqual(["logs"]);
    });

    it.skipIf(PERMISSIONS_SKIP !== undefined)("CA-14 reports once the cause when the directory cannot be written", () => {
        mkdirSync(logs());
        chmodSync(logs(), 0o500);
        const journal = destination();
        journal.open(logs());
        journal.write("after\n");
        expect(failures).toHaveLength(1);
        expect(failures[0]).toMatch(/EACCES|EPERM/);
        expect(console).toEqual(["after\n"]);
    });

    it("CA-14 goes on without a word when no one asked to hear of a failure", () => {
        writeFileSync(logs(), "not a directory");
        const journal = new JournalDestination({ now: () => STARTED_AT }, { write: (line: string) => { console.push(line); } });
        journal.open(logs());
        journal.write("after\n");
        expect(console).toEqual(["after\n"]);
    });

    it("CA-14 reports a failure of the open that comes after the callback is registered, even if the callback writes to the journal", () => {
        writeFileSync(logs(), "not a directory");
        const journal = new JournalDestination({ now: () => STARTED_AT }, { write: (line: string) => { console.push(line); } });
        journal.onFailure(cause => { failures.push(cause); journal.write("LOGS_FILE_ERROR\n"); });
        journal.open(logs());
        expect(failures).toHaveLength(1);
        expect(console).toEqual(["LOGS_FILE_ERROR\n"]);
    });

    it("CA-14 reports the failure of a write even when the file cannot be closed afterwards", () => {
        const journal = new JournalDestination({ now: () => STARTED_AT }, { write: (line: string) => { console.push(line); } },
            (descriptor) => { closeSync(descriptor); throw new Error("EIO: i/o error"); });
        journal.onFailure(cause => failures.push(cause));
        journal.open(logs());
        expect(() => journal.write("one\n")).not.toThrow();
        expect(failures).toEqual(["EIO: i/o error"]);
        expect(console).toEqual(["one\n"]);
    });

    it("CA-14 stops writing to the file after a write fails, as a full disk makes it fail, reports once, and the console goes on", () => {
        let accepted = 1;
        let opened = -1;
        const journal = new JournalDestination({ now: () => STARTED_AT }, { write: (line: string) => { console.push(line); } },
            (descriptor, line) => { opened = descriptor; if (accepted-- <= 0) throw new Error("ENOSPC: no space left on device"); writeSync(descriptor, line); });
        journal.onFailure(cause => failures.push(cause));
        journal.open(logs());
        journal.write("one\n");
        journal.write("two\n");
        journal.write("three\n");
        expect(failures).toEqual(["ENOSPC: no space left on device"]);
        expect(() => fstatSync(opened)).toThrow(/EBADF/);
        expect(console).toEqual(["one\n", "two\n", "three\n"]);
        expect(readFileSync(file(), "utf8")).toBe("one\n");
    });
});
