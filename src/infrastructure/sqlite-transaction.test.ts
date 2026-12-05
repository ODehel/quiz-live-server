import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { SqliteTransaction } from "./sqlite-transaction";

let database: Database.Database;
let transaction: SqliteTransaction;

function rowCount(): unknown {
    return database.prepare("SELECT COUNT(*) FROM T_ROW").pluck().get();
}

beforeEach(() => {
    database = new Database(":memory:");
    database.prepare("CREATE TABLE T_ROW (ROW_ID TEXT PRIMARY KEY)").run();
    transaction = new SqliteTransaction(database);
});

describe("SqliteTransaction.run(work) - the writes of the work are all kept or all dropped", () => {
    it("should keep every write of the work and answer what the work answers", () => {
        const answer = transaction.run(() => {
            database.prepare("INSERT INTO T_ROW (ROW_ID) VALUES ('a')").run();
            database.prepare("INSERT INTO T_ROW (ROW_ID) VALUES ('b')").run();
            return "done";
        });

        expect(answer).toBe("done");
        expect(rowCount()).toBe(2);
    });
    it("should drop every write of the work, and throw what the work threw, when the work fails after writing", () => {
        const failure = new Error("failed");

        expect(() => transaction.run(() => {
            database.prepare("INSERT INTO T_ROW (ROW_ID) VALUES ('a')").run();
            throw failure;
        })).toThrow(failure);

        expect(rowCount()).toBe(0);
    });
    it("should keep a write made by a transaction of its own inside the work, and drop it with the rest when the work fails", () => {
        expect(() => transaction.run(() => {
            database.transaction(() => database.prepare("INSERT INTO T_ROW (ROW_ID) VALUES ('a')").run())();
            throw new Error("failed");
        })).toThrow("failed");

        expect(rowCount()).toBe(0);
    });
});
