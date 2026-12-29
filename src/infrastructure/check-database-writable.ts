import { Database } from "better-sqlite3";

// Throws the cause SQLite gives when the database cannot be written: a read-only file, a directory where its journal cannot be
// created, or a write lock that another connection still holds after the wait of this one.
// Only a write tells: BEGIN IMMEDIATE alone succeeds on a read-only file or directory. The user_version is written and the
// transaction always rolled back, so that the file is not changed.
export function checkDatabaseWritable(database: Database): void {
    try {
        database.exec("BEGIN IMMEDIATE");
        database.exec("PRAGMA user_version = 1");
    } finally {
        if (database.inTransaction) database.exec("ROLLBACK");
    }
}
