import { describe, expect, it, vi } from "vitest";
import { createJournalLogger } from "./journal-logger";

// US-022 CA-6 to CA-8: the shape of every line of the journal.
function linesOf(write: (log: ReturnType<typeof createJournalLogger>) => void): Record<string, unknown>[] {
    const lines: Record<string, unknown>[] = [];
    write(createJournalLogger({ write: (line: string) => { lines.push(JSON.parse(line) as Record<string, unknown>); } }));
    return lines;
}

describe("The logger of the hub journal (US-022, CA-6 to CA-8)", () => {
    it("CA-7 writes the time as `timestamp`, in ISO 8601 UTC with milliseconds, instead of `time`", () => {
        vi.useFakeTimers({ now: new Date("2027-01-02T20:30:00.123Z") });
        try {
            const [line] = linesOf(log => log.info({ event: "SOMETHING_HAPPENED" }));
            expect(line).toEqual(expect.objectContaining({ timestamp: "2027-01-02T20:30:00.123Z" }));
            expect(line).not.toHaveProperty("time");
        } finally {
            vi.useRealTimers();
        }
    });
    it("CA-8 writes the level as a readable string", () => {
        const lines = linesOf(log => { log.info({ event: "A" }); log.warn({ event: "B" }); log.error({ event: "C" }); });
        expect(lines.map(line => line.level)).toEqual(["INFO", "WARN", "ERROR"]);
    });
    it("CA-6 keeps the event and the message as they are given", () => {
        const [named, plain] = linesOf(log => { log.info({ event: "SOMETHING_HAPPENED", ip: "192.168.1.100" }); log.warn("Authentication failed"); });
        expect(named).toEqual(expect.objectContaining({ event: "SOMETHING_HAPPENED", ip: "192.168.1.100" }));
        expect(plain).toEqual(expect.objectContaining({ msg: "Authentication failed" }));
    });
    it("CA-6 writes neither the process id nor the host name of pino", () => {
        const [line] = linesOf(log => log.info({ event: "A" }));
        expect(Object.keys(line!).sort()).toEqual(["event", "level", "timestamp"]);
    });
});
