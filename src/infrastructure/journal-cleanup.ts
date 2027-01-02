import { readdirSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { Clock } from "../common/clock.interface";
import { isJournalFileName } from "./journal-file-name";

const RETENTION_MS = 30 * 86_400_000;

export interface JournalCleanupReporter {
    done(deletedCount: number): void;
    failed(file: string, error: string): void;
}

// The journals of the hub that were last written more than 30 days ago are deleted (US-022 CA-13): the age is the last write, not the date in the name,
// and nothing else in the directory is touched. A journal that cannot be deleted is reported and skipped (CA-31), so that the hub still starts.
// A directory that is missing or unreadable holds nothing to delete: the file of this start reports its own failure (CA-14).
export class JournalCleanup {
    constructor(
        private readonly clock: Clock,
        private readonly reporter: JournalCleanupReporter,
        private readonly remove: (path: string) => void = unlinkSync,
        private readonly lastWrite: (path: string) => number = path => statSync(path).mtimeMs
    ) {}

    run(directory: string): void {
        const oldest = this.clock.now().getTime() - RETENTION_MS;
        const deleted = journalsIn(directory).filter(name => this.isWrittenBefore(join(directory, name), oldest)).filter(name => this.delete(directory, name));
        this.reporter.done(deleted.length);
    }

    // A journal that vanished or cannot be read between the listing and here is left alone: it is not a reason to stop the start of the hub (CA-31).
    private isWrittenBefore(path: string, limit: number): boolean {
        try {
            return this.lastWrite(path) < limit;
        } catch {
            return false;
        }
    }

    private delete(directory: string, name: string): boolean {
        try {
            this.remove(join(directory, name));
            return true;
        } catch (error) {
            this.reporter.failed(name, error instanceof Error ? error.message : String(error));
            return false;
        }
    }
}

function journalsIn(directory: string): string[] {
    try {
        return readdirSync(directory, { withFileTypes: true }).filter(entry => entry.isFile() && isJournalFileName(entry.name)).map(entry => entry.name);
    } catch {
        return [];
    }
}
