import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SoundRepositoryJinglePaths } from "./sound-repository-jingle-paths";
import { SqliteSoundRepository } from "./sqlite-sound-repository";

const SOUND_ID = "019d9a00-0000-7000-8000-000000000001";

let database: Database.Database;
let repository: SqliteSoundRepository;
let paths: SoundRepositoryJinglePaths;

beforeEach(() => {
    database = new Database(":memory:");
    repository = new SqliteSoundRepository(database);
    paths = new SoundRepositoryJinglePaths(repository);
});

afterEach(() => {
    database.close();
});

describe("US-017/CA-25 and CA-37 - The path of the file of a jingle is read in the database", () => {
    it("gives the path of the file of the jingle that has the id, as the API answers its url", () => {
        repository.insert({ id: SOUND_ID, name: "Générique intro", filename: "stored-name.wav", created_at: "2026-12-09T10:00:00.000Z" });

        expect(paths.pathOf(SOUND_ID)).toBe("/uploads/sounds/stored-name.wav");
    });

    it("gives no path for an id that no jingle has", () => {
        repository.insert({ id: SOUND_ID, name: "Générique intro", filename: `${SOUND_ID}.wav`, created_at: "2026-12-09T10:00:00.000Z" });

        expect(paths.pathOf("019d9a00-0000-7000-8000-000000000999")).toBeUndefined();
    });
});
