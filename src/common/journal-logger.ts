import pino from "pino";
import { Clock } from "./clock.interface";

// The only `pino()` of the hub (US-022 CA-5): the composition makes it once and hands it to whoever writes in the journal, Fastify included.
// A line holds `timestamp` (ISO 8601 UTC, milliseconds) and `level` ("INFO", "WARN", "ERROR") in place of the `time` and the numeric level of pino (CA-6 to CA-8).
export function createJournalLogger(clock: Clock, stream?: { write(line: string): void }): pino.Logger {
    return pino({
        base: undefined,
        timestamp: () => `,"timestamp":"${clock.now().toISOString()}"`,
        formatters: { level: (label: string) => ({ level: label.toUpperCase() }) }
    }, stream);
}
