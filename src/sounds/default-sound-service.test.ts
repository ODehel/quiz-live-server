import SqliteDatabase, { Database } from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InvalidMediaTypeError } from "../common/invalid-media-type-error";
import { MediaStorage } from "../common/media-storage.interface";
import { NotFoundError } from "../common/not-found-error";
import { callsWaitingForEachOther } from "../test-support/calls-waiting-for-each-other";
import { DefaultSoundService } from "./default-sound-service";
import { SoundAlreadyExistsError } from "./sound-already-exists-error";
import { SoundReporter } from "./sound-reporter.interface";
import { SqliteSoundRepository } from "./sqlite-sound-repository";

const ID = "019d9a00-0000-7000-8000-000000000001";
const NOW = "2026-12-09T10:00:00.000Z";
const WAV = Buffer.concat([Buffer.from("RIFF"), Buffer.from([4, 0, 0, 0]), Buffer.from("WAVE"), Buffer.from([1, 2, 3])]);
const wav = { mimeType: "audio/wav", content: WAV };
const UPLOADED = { id: ID, name: "Générique intro", filename: `${ID}.wav`, url: `/uploads/sounds/${ID}.wav`, created_at: NOW };

let database: Database;
let repository: SqliteSoundRepository;
let storage: MediaStorage;
let reporter: SoundReporter;
let service: DefaultSoundService;

beforeEach(() => {
    database = new SqliteDatabase(":memory:");
    repository = new SqliteSoundRepository(database);
    storage = { write: vi.fn().mockResolvedValue(undefined), remove: vi.fn().mockResolvedValue(undefined) };
    reporter = { uploaded: vi.fn(), deleted: vi.fn(), deleteFileError: vi.fn() };
    service = new DefaultSoundService({ now: () => new Date(NOW) }, { generate: () => ID }, repository, storage, reporter);
});

afterEach(() => {
    database.close();
});

describe("US-017/CA-1 and CA-2 - A jingle is uploaded", () => {
    it("returns the jingle with its id, its name, its file named after its id, its relative url and its date", async () => {
        expect(await service.upload("Générique intro", wav)).toEqual(UPLOADED);
    });

    it("writes the bytes in a file named <sound uuid>.wav", async () => {
        await service.upload("Générique intro", wav);

        expect(storage.write).toHaveBeenCalledExactlyOnceWith(`${ID}.wav`, WAV);
    });

    it("stores the jingle", async () => {
        await service.upload("Générique intro", wav);

        expect(repository.getById(ID)).toEqual({ id: ID, name: "Générique intro", filename: `${ID}.wav`, created_at: NOW });
    });

    it("reports SOUND_UPLOADED with the jingle, its file and its size", async () => {
        await service.upload("Générique intro", wav);

        expect(reporter.uploaded).toHaveBeenCalledExactlyOnceWith({ soundId: ID, name: "Générique intro", filename: `${ID}.wav`, sizeBytes: WAV.length });
    });
});

describe("US-017/CA-7 and CA-9 - A refused upload writes and stores nothing", () => {
    const expectNothingDone = () => {
        expect(storage.write).not.toHaveBeenCalled();
        expect(repository.count()).toBe(1);
        expect(reporter.uploaded).not.toHaveBeenCalled();
    };

    beforeEach(() => {
        repository.insert({ id: "019d9a00-0000-7000-8000-000000000000", name: "Applaudissements", filename: "019d9a00-0000-7000-8000-000000000000.wav", created_at: NOW });
    });

    it.each([
        ["CA-7: a WAV announced as audio/x-wav", { mimeType: "audio/x-wav", content: WAV }],
        ["CA-7: a WAV announced as audio/wave", { mimeType: "audio/wave", content: WAV }],
        ["CA-7: an MP3 announced as audio/wav", { mimeType: "audio/wav", content: Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0, 0, 0]) }]
    ])("%s is refused with InvalidMediaTypeError", async (_name, file) => {
        await expect(service.upload("Générique intro", file)).rejects.toBeInstanceOf(InvalidMediaTypeError);
        expectNothingDone();
    });

    it("CA-9: a name taken in another ASCII case is refused with SoundAlreadyExistsError", async () => {
        await expect(service.upload("APPLAUDISSEMENTS", wav)).rejects.toBeInstanceOf(SoundAlreadyExistsError);
        expectNothingDone();
    });

    it("CA-7 before CA-9: a file that is not a WAV, under a name taken, is refused for its format", async () => {
        await expect(service.upload("Applaudissements", { mimeType: "audio/mpeg", content: WAV })).rejects.toBeInstanceOf(InvalidMediaTypeError);
    });
});

describe("US-017 (failure of the disk) - A file that cannot be written stores no jingle", () => {
    it("rejects with the error of the disk, and stores and reports nothing", async () => {
        const failure = new Error("EACCES: permission denied");
        vi.mocked(storage.write).mockRejectedValue(failure);

        await expect(service.upload("Générique intro", wav)).rejects.toBe(failure);
        expect(repository.count()).toBe(0);
        expect(reporter.uploaded).not.toHaveBeenCalled();
    });
});

describe("US-017/CA-9 (two uploads at the same time) - The second upload of a name is refused and its file removed", () => {
    const LOSER_ID = "019d9a00-0000-7000-8000-000000000002";

    beforeEach(() => {
        const ids = [ID, LOSER_ID];
        storage = { write: vi.fn(callsWaitingForEachOther(2)), remove: vi.fn().mockResolvedValue(undefined) };
        service = new DefaultSoundService({ now: () => new Date(NOW) }, { generate: () => ids.shift() ?? "" }, repository, storage, reporter);
    });

    // Both uploads pass the check of the name before either is inserted: the first is stored alone and reported once, the second refused.
    async function uploadTwiceAtTheSameTimeThenExpectTheFirstStoredAlone(): Promise<void> {
        const first = service.upload("Générique intro", wav);
        const second = service.upload("générique INTRO", wav);

        await expect(second).rejects.toBeInstanceOf(SoundAlreadyExistsError);
        expect(await first).toEqual(UPLOADED);
        expect(repository.getAll(1, 20)).toEqual([{ id: ID, name: "Générique intro", filename: `${ID}.wav`, created_at: NOW }]);
        expect(reporter.uploaded).toHaveBeenCalledOnce();
    }

    it("stores the first, refuses the second with SoundAlreadyExistsError, and removes the file of the second only", async () => {
        await uploadTwiceAtTheSameTimeThenExpectTheFirstStoredAlone();

        expect(storage.remove).toHaveBeenCalledExactlyOnceWith(`${LOSER_ID}.wav`);
        expect(reporter.deleteFileError).not.toHaveBeenCalled();
    });

    it("still refuses the second with SoundAlreadyExistsError when its file cannot be removed, and reports SOUND_DELETE_FILE_ERROR", async () => {
        vi.mocked(storage.remove).mockRejectedValue(new Error("EBUSY: resource busy or locked"));

        await uploadTwiceAtTheSameTimeThenExpectTheFirstStoredAlone();

        expect(reporter.deleteFileError).toHaveBeenCalledExactlyOnceWith({ soundId: LOSER_ID, filename: `${LOSER_ID}.wav`, error: "EBUSY: resource busy or locked" });
    });
});

describe("US-017/CA-35 (failure of the database) - The file of a jingle whose insertion fails is removed", () => {
    const failure = new Error("SQLITE_IOERR: disk I/O error");

    beforeEach(() => {
        vi.spyOn(repository, "insert").mockImplementation(() => {
            throw failure;
        });
    });

    it("rejects with the error of the database, removes the file written, and reports nothing", async () => {
        await expect(service.upload("Générique intro", wav)).rejects.toBe(failure);
        expect(storage.remove).toHaveBeenCalledExactlyOnceWith(`${ID}.wav`);
        expect(reporter.uploaded).not.toHaveBeenCalled();
        expect(reporter.deleteFileError).not.toHaveBeenCalled();
    });

    it("still rejects with the error of the database when the file cannot be removed, and reports SOUND_DELETE_FILE_ERROR", async () => {
        vi.mocked(storage.remove).mockRejectedValue(new Error("EBUSY: resource busy or locked"));

        await expect(service.upload("Générique intro", wav)).rejects.toBe(failure);
        expect(reporter.deleteFileError).toHaveBeenCalledExactlyOnceWith({ soundId: ID, filename: `${ID}.wav`, error: "EBUSY: resource busy or locked" });
        expect(reporter.uploaded).not.toHaveBeenCalled();
    });
});

const UNKNOWN_ID = "019d9a00-0000-7000-8000-000000000999";
const OLDER = { id: "019d9a00-0000-7000-8000-000000000000", name: "Applaudissements", filename: "019d9a00-0000-7000-8000-000000000000.wav", created_at: "2026-12-09T09:00:00.000Z" };

describe("US-017/CA-15 and CA-16 - A jingle is read by its id", () => {
    it("returns the jingle with its relative url", async () => {
        await service.upload("Générique intro", wav);

        expect(service.getById(ID)).toEqual(UPLOADED);
    });

    it("refuses an id that no jingle has with NotFoundError", () => {
        expect(() => service.getById(UNKNOWN_ID)).toThrow(NotFoundError);
    });
});

describe("US-017/CA-11, CA-12 and CA-14 - The jingles are listed by page", () => {
    it("returns the page of the jingles, the newest first, each with its relative url, and the metadata", async () => {
        repository.insert(OLDER);
        await service.upload("Générique intro", wav);

        expect(service.getAll(1, 1)).toEqual({ data: [UPLOADED], page: 1, limit: 1, total: 2, total_pages: 2 });
        expect(service.getAll(2, 1)).toEqual({ data: [{ ...OLDER, url: `/uploads/sounds/${OLDER.filename}` }], page: 2, limit: 1, total: 2, total_pages: 2 });
    });

    it("returns no jingle and no page when there is none", () => {
        expect(service.getAll(1, 20)).toEqual({ data: [], page: 1, limit: 20, total: 0, total_pages: 0 });
    });
});

describe("US-017/CA-18, CA-19 and CA-21 - A jingle is deleted with its file", () => {
    beforeEach(() => {
        repository.insert(OLDER);
    });

    it("CA-18: removes the file of the jingle and its row, and reports SOUND_DELETED", async () => {
        await service.remove(OLDER.id);

        expect(storage.remove).toHaveBeenCalledExactlyOnceWith(OLDER.filename);
        expect(repository.getById(OLDER.id)).toBeUndefined();
        expect(reporter.deleted).toHaveBeenCalledExactlyOnceWith({ soundId: OLDER.id, name: OLDER.name, filename: OLDER.filename });
        expect(reporter.deleteFileError).not.toHaveBeenCalled();
    });

    it("CA-19: refuses an id that no jingle has with NotFoundError, and removes nothing", async () => {
        await expect(service.remove(UNKNOWN_ID)).rejects.toBeInstanceOf(NotFoundError);
        expect(storage.remove).not.toHaveBeenCalled();
        expect(repository.count()).toBe(1);
    });

    it.each([
        ["an error", new Error("ENOENT: no such file or directory"), "ENOENT: no such file or directory"],
        ["a value that is not an error", "disk gone", "disk gone"]
    ])("CA-21: deletes the row when the file cannot be removed (%s), and reports SOUND_DELETE_FILE_ERROR then SOUND_DELETED", async (_name, failure, message) => {
        vi.mocked(storage.remove).mockRejectedValue(failure);

        await service.remove(OLDER.id);

        expect(repository.getById(OLDER.id)).toBeUndefined();
        expect(reporter.deleteFileError).toHaveBeenCalledExactlyOnceWith({ soundId: OLDER.id, filename: OLDER.filename, error: message });
        expect(reporter.deleted).toHaveBeenCalledExactlyOnceWith({ soundId: OLDER.id, name: OLDER.name, filename: OLDER.filename });
    });
});
