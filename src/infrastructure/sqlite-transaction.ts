import { Database } from "better-sqlite3";
import { Transaction } from "../common/transaction.interface";

export class SqliteTransaction implements Transaction {
    constructor(private readonly db: Database) {
    }

    run<T>(work: () => T): T {
        return this.db.transaction(work)();
    }
}
