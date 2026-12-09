import SqliteDatabase, { Database } from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InvalidMediaTypeError } from "../common/invalid-media-type-error";
import { MediaStorage } from "../common/media-storage.interface";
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
