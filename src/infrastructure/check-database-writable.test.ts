import { chmodSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { filePermissionsSkipReason, restorePermissions } from "../test-support/file-permissions";
import { checkDatabaseWritable } from "./check-database-writable";

const PERMISSIONS_SKIP = filePermissionsSkipReason();

describe("checkDatabaseWritable", () => {
    let directory: string;
    let databasePath: string;
    let opened: Database.Database[];

    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), "quiz-writable-"));
        databasePath = join(directory, "hub.db");
        opened = [];
        const database = open(databasePath);
        database.exec("CREATE TABLE T (A)");
        database.pragma("user_version = 7");
    });

    afterEach(() => {
        opened.forEach(database => database.close());
        restorePermissions(directory);
        rmSync(directory, { recursive: true, force: true });
    });

    function open(path: string, options?: Database.Options): Database.Database {
        const database = new Database(path, options);
        opened.push(database);
        return database;
    }

    it("leaves a database that can be written byte for byte as it was, outside any transaction", () => {
        const before = readFileSync(databasePath);
        const database = open(databasePath);

        checkDatabaseWritable(database);

        expect(database.inTransaction).toBe(false);
        expect(database.pragma("user_version", { simple: true })).toBe(7);
        expect(readFileSync(databasePath).equals(before)).toBe(true);
    });

    it("accepts a database in memory", () => {
        expect(() => checkDatabaseWritable(open(":memory:"))).not.toThrow();
    });

    // A connection opened read-only refuses writes even as root, where file permissions have no effect.
    it("throws the cause of SQLite on a database that cannot be written, and leaves no transaction open", () => {
        const database = open(databasePath, { readonly: true });

        expect(() => checkDatabaseWritable(database)).toThrow("attempt to write a readonly database");
        expect(database.inTransaction).toBe(false);
    });

    // The lock is still held after the wait of the connection: the database cannot be written now.
    it("throws the cause of SQLite on a database whose write lock is held by another connection, and leaves no transaction open", () => {
        open(databasePath).exec("BEGIN IMMEDIATE");
        const database = open(databasePath, { timeout: 10 });

        expect(() => checkDatabaseWritable(database)).toThrow("database is locked");
        expect(database.inTransaction).toBe(false);
    });

    // The lock is taken before the directory is closed: nothing but the lock tells the check that it cannot write.
    it.skipIf(PERMISSIONS_SKIP !== undefined)("throws on a locked database in a read-only directory (skipped as root, on Windows, or where file permissions have no effect)", () => {
        open(databasePath).exec("BEGIN IMMEDIATE");
        chmodSync(directory, 0o555);
        const database = open(databasePath, { timeout: 10 });

        expect(() => checkDatabaseWritable(database)).toThrow("database is locked");
    });

    it.skipIf(PERMISSIONS_SKIP !== undefined)("throws on a writable file in a read-only directory, where the journal cannot be created (skipped as root, on Windows, or where file permissions have no effect)", () => {
        chmodSync(directory, 0o555);
        const database = open(databasePath);

        expect(() => checkDatabaseWritable(database)).toThrow("attempt to write a readonly database");
    });
});
