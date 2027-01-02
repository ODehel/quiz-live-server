import { describe, expect, it } from "vitest";
import { isJournalFileName, journalFileNameStartedAt } from "./journal-file-name";

// US-022 CA-11 and CA-13: the cleanup recognises the files that the hub makes, whatever the rule of their name becomes.
describe("journal file name", () => {
    it("CA-11 names the file after the UTC time of the start, with dashes in place of the colons", () => {
        expect(journalFileNameStartedAt(new Date("2027-01-02T19:15:03.456Z"))).toBe("hub-2027-01-02T19-15-03Z.log");
    });

    it("CA-13 recognises the name of a file that the hub makes", () => {
        expect(isJournalFileName(journalFileNameStartedAt(new Date("2027-01-02T19:15:03.456Z")))).toBe(true);
    });

    it.each(["hub-.log", "hub-x.log.bak", "other-x.log", "x-hub-x.log", "hub-x.txt", "notes.txt", "hub-x.LOG"])("CA-13 does not recognise %s", name => {
        expect(isJournalFileName(name)).toBe(false);
    });

    it("CA-13 recognises a name of at least one character between the prefix and the suffix", () => {
        expect(isJournalFileName("hub-x.log")).toBe(true);
    });
});
