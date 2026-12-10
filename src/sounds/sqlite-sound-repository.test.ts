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

describe("US-017/CA-11, CA-12 and CA-14 - The jingles are listed by page, the newest first", () => {
    const OLDEST = sound("019d9a00-0000-7000-8000-000000000001", "Un", "2026-12-09T09:00:00.000Z");
    const SAME_DATE_LOW_ID = sound("019d9a00-0000-7000-8000-000000000002", "Deux", "2026-12-09T10:00:00.000Z");
    const SAME_DATE_HIGH_ID = sound("019d9a00-0000-7000-8000-000000000003", "Trois", "2026-12-09T10:00:00.000Z");
    const NEWEST = sound("019d9a00-0000-7000-8000-000000000000", "Quatre", "2026-12-09T11:00:00.000Z");

    beforeEach(() => {
        [SAME_DATE_LOW_ID, OLDEST, NEWEST, SAME_DATE_HIGH_ID].forEach(stored => repository.insert(stored));
    });

    it("sorts by date of creation descending, then by id descending", () => {
        expect(repository.getAll(1, 20)).toEqual([NEWEST, SAME_DATE_HIGH_ID, SAME_DATE_LOW_ID, OLDEST]);
    });

    it.each([
        [1, 3, [NEWEST, SAME_DATE_HIGH_ID, SAME_DATE_LOW_ID]],
        [2, 3, [OLDEST]],
        [2, 2, [SAME_DATE_LOW_ID, OLDEST]],
        [3, 2, []]
    ])("gives the page %i of %i jingles", (page, limit, expected) => {
        expect(repository.getAll(page, limit)).toEqual(expected);
    });

    it("counts every jingle", () => {
        expect(repository.count()).toBe(4);
    });

    it("counts no jingle in an empty table", () => {
        expect(new SqliteSoundRepository(new Database(":memory:")).count()).toBe(0);
    });
});

describe("US-017/CA-9 - A name is taken by a jingle whatever the case of its ASCII letters", () => {
    beforeEach(() => {
        repository.insert(sound("019d9a00-0000-7000-8000-000000000001", "Générique intro"));
    });

    it.each(["Générique intro", "générique intro", "GéNéRIQUE INTRO"])("finds %s taken", (name) => {
        expect(repository.isNameTaken(name)).toBe(true);
    });

    it.each(["GÉNÉRIQUE INTRO", "Générique", "Générique intro 2"])("finds %s free", (name) => {
        expect(repository.isNameTaken(name)).toBe(false);
    });
});

describe("US-017/CA-9 - A jingle is not inserted under a name taken whatever the case of its ASCII letters (two uploads at the same time)", () => {
    beforeEach(() => {
        repository.insert(FIRST);
    });

    it("answers false and stores nothing for a name taken in another ASCII case", () => {
        expect(repository.insert(sound("019d9a00-0000-7000-8000-000000000002", "générique INTRO"))).toBe(false);
        expect(repository.getAll(1, 20)).toEqual([FIRST]);
    });

    it("answers true and stores the jingle for a name whose non-ASCII letters only differ in case", () => {
        const other = sound("019d9a00-0000-7000-8000-000000000002", "GÉNÉRIQUE INTRO");

        expect(repository.insert(other)).toBe(true);
        expect(repository.getById(other.id)).toEqual(other);
    });

    it.each([
        ["an id taken", { ...sound(FIRST.id, "Applaudissements"), filename: "019d9a00-0000-7000-8000-000000000002.wav" }, "UNIQUE constraint failed: T_SOUND_SND.SND_ID"],
        ["a file taken", { ...sound("019d9a00-0000-7000-8000-000000000002", "Applaudissements"), filename: FIRST.filename }, "UNIQUE constraint failed: T_SOUND_SND.SND_FILENAME"]
    ])("throws the refusal of the database for %s under a free name", (_name, other, message) => {
        expect(() => repository.insert(other)).toThrow(message);
        expect(repository.getAll(1, 20)).toEqual([FIRST]);
    });
});

describe("US-017/CA-18 - A jingle is deleted by its id", () => {
    const SECOND = sound("019d9a00-0000-7000-8000-000000000002", "Applaudissements");

    it("deletes the row of the jingle and keeps the others", () => {
        repository.insert(FIRST);
        repository.insert(SECOND);

        repository.delete(FIRST.id);

        expect(repository.getById(FIRST.id)).toBeUndefined();
        expect(repository.getAll(1, 20)).toEqual([SECOND]);
    });
});
