import { Database } from "better-sqlite3";

function isLockedByAnotherConnection(error: unknown): boolean {
    return (error as { code: string }).code.startsWith("SQLITE_BUSY");
}

// Throws the cause SQLite gives when the database cannot be written: a read-only file, or a directory where its journal cannot be created.
// Only a write tells: BEGIN IMMEDIATE alone succeeds on both. The user_version is written with its own value and the transaction rolled back,
// so that the file is not changed. A lock held by another connection says nothing about the right to write: it is accepted.
export function checkDatabaseWritable(database: Database): void {
    try {
        database.exec("BEGIN IMMEDIATE");
        database.pragma(`user_version = ${database.pragma("user_version", { simple: true })}`);
    } catch (error) {
        if (!isLockedByAnotherConnection(error)) throw error;
    } finally {
        if (database.inTransaction) database.exec("ROLLBACK");
    }
}
