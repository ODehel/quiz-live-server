// The name of a journal file, written once for the hub that makes it and the cleanup that deletes it (US-022 CA-11, CA-13).
const PREFIX = "hub-";
const SUFFIX = ".log";

// `hub-2027-01-02T19-15-03Z.log`: the UTC time of the start, with dashes in place of the colons that Windows forbids.
export function journalFileNameStartedAt(start: Date): string {
    return PREFIX + start.toISOString().slice(0, 19).replaceAll(":", "-") + "Z" + SUFFIX;
}

export function isJournalFileName(name: string): boolean {
    return name.startsWith(PREFIX) && name.endsWith(SUFFIX) && name.length > PREFIX.length + SUFFIX.length;
}
