import { closeSync, mkdirSync, openSync, writeSync } from "node:fs";
import { join } from "node:path";
import { Clock } from "../common/clock.interface";

type LineSink = { write(line: string): void };

// Where the lines of the journal go (US-022 CA-11, CA-14): the console, always, and the file of this start of the hub once it is opened.
// The lines written before the opening wait for it, so that the file holds the same lines as the console from the first one; a hub that is refused
// before the opening never makes the file. Writes are synchronous, so that the line of a crash is in the file before the process ends.
// A file that cannot be opened or written stops the file only: the failure is reported once, and the console goes on.
export class JournalDestination {
    private descriptor: number | undefined;
    private readonly waiting: string[] = [];
    private opened = false;
    private report: (cause: string) => void = () => {};

    constructor(
        private readonly clock: Clock,
        private readonly console: LineSink,
        private readonly writeToFile: (descriptor: number, line: string) => void = writeSync
    ) {}

    // The hub reports through its own logger, which writes here: the callback is given before the file is opened.
    onFailure(report: (cause: string) => void): void {
        this.report = report;
    }

    write(line: string): void {
        this.console.write(line);
        if (!this.opened) {
            this.waiting.push(line);
        } else if (this.descriptor !== undefined) {
            this.tryFile(() => this.writeToFile(this.descriptor!, line));
        }
    }

    open(directory: string): void {
        this.opened = true;
        const waiting = this.waiting.splice(0);
        this.tryFile(() => {
            mkdirSync(directory, { recursive: true });
            this.descriptor = openSync(join(directory, nameOfFileStartedAt(this.clock.now())), "a");
            waiting.forEach(line => this.writeToFile(this.descriptor!, line));
        });
    }

    private tryFile(work: () => void): void {
        try {
            work();
        } catch (error) {
            this.stopFile();
            this.report(error instanceof Error ? error.message : String(error));
        }
    }

    private stopFile(): void {
        const descriptor = this.descriptor;
        this.descriptor = undefined;
        // A descriptor that cannot be closed is no reason to lose the report of the failure that led here.
        try {
            if (descriptor !== undefined) closeSync(descriptor);
        } catch { /* nothing more can be done with this file */ }
    }
}

// `hub-2027-01-02T19-15-03Z.log`: the UTC time of the start, with dashes in place of the colons that Windows forbids.
function nameOfFileStartedAt(start: Date): string {
    return "hub-" + start.toISOString().slice(0, 19).replaceAll(":", "-") + "Z.log";
}
