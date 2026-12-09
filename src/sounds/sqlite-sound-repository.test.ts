import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteSoundRepository } from "./sqlite-sound-repository";

const sound = (id: string, name: string, created_at = "2026-12-09T10:00:00.000Z") => ({ id, name, filename: `${id}.wav`, created_at });
const FIRST = sound("019d9a00-0000-7000-8000-000000000001", "Générique intro");

let database: Database.Database;
let repository: SqliteSoundRepository;

beforeEach(() => {
    database = new Database(":memory:");
    repository = new SqliteSoundRepository(database);
});

afterEach(() => {
    database.close();
});

describe("US-017/CA-1 and CA-15 - A jingle is stored, then read by its id", () => {
    it("reads the jingle that was inserted, with its name, its file and its date", () => {
        repository.insert(FIRST);

        expect(repository.getById(FIRST.id)).toEqual(FIRST);
    });

    it("reads nothing for an id that no jingle has", () => {
        repository.insert(FIRST);

        expect(repository.getById("019d9a00-0000-7000-8000-000000000999")).toBeUndefined();
    });
});
