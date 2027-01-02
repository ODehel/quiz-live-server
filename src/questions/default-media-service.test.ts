import SqliteDatabase, { Database } from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MediaStorage } from "../common/media-storage.interface";
import { NotFoundError } from "../common/not-found-error";
import { SqliteThemeRepository } from "../themes/sqlite-theme-repository";
import { DefaultMediaService } from "./default-media-service";
import { InvalidMediaTypeError } from "../common/invalid-media-type-error";
import { ActiveGameQuestions } from "./active-game-questions.interface";
import { MediaNotFoundError } from "./media-not-found-error";
import { MediaReporter } from "./media-reporter.interface";
import { QuestionBeingPlayedError } from "./question-being-played-error";
import { Question } from "./question.interface";
import { SqliteQuestionRepository } from "./sqlite-question-repository";
import { questionIdOf } from "./question-id";

const THEME_ID = "019d6c17-1c08-7161-9358-fe4a116fa000";
const QUESTION_ID = questionIdOf("019d6c17-1c08-7161-9358-fe4a116fa388");
const NOW = "2026-12-07T10:00:00.000Z";
const IMAGE_PATH = `/uploads/questions/${QUESTION_ID}-image.jpg`;
const AUDIO_PATH = `/uploads/questions/${QUESTION_ID}-audio.wav`;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const WAV = Buffer.concat([Buffer.from("RIFF"), Buffer.from([4, 0, 0, 0]), Buffer.from("WAVE"), Buffer.from([1, 2, 3])]);
const jpeg = { mimeType: "image/jpeg", content: JPEG };
const wav = { mimeType: "audio/wav", content: WAV };

let database: Database;
let repository: SqliteQuestionRepository;
let storage: MediaStorage;
let reporter: MediaReporter;
let activeGame: ActiveGameQuestions;
let calls: string[];
let service: DefaultMediaService;
let question: Question;

beforeEach(() => {
    database = new SqliteDatabase(":memory:");
    new SqliteThemeRepository(database).insert({ id: THEME_ID, name: "Theme parent", created_at: NOW, last_updated_at: null });
    repository = new SqliteQuestionRepository(database);
    question = {
        id: QUESTION_ID, type: "SPEED", theme_id: THEME_ID, title: "Quelle est la capitale de la France", correct_answer: "Paris",
        level: 3, time_limit: 30, points: 10, image_path: null, audio_path: null, created_at: "2026-12-01T10:00:00.000Z", last_updated_at: null
    };
    repository.insert(question);
    calls = [];
    storage = {
        write: vi.fn((filename: string) => { calls.push(`write ${filename}`); return Promise.resolve(); }),
        remove: vi.fn((filename: string) => { calls.push(`remove ${filename}`); return Promise.resolve(); })
    };
    reporter = { uploaded: vi.fn(), replaced: vi.fn(), deleted: vi.fn(), deleteFileError: vi.fn() };
    const update = repository.update.bind(repository);
    vi.spyOn(repository, "update").mockImplementation(updated => { calls.push("update"); update(updated); });
    activeGame = { isInActiveGame: vi.fn().mockReturnValue(false) };
    service = new DefaultMediaService({ now: () => new Date(NOW) }, repository, storage, reporter, activeGame);
});

afterEach(() => {
    database.close();
});

// The state of the question before the call: what the preparation does is not part of the calls that the tests observe.
const hold = (image: string | null, audio: string | null) => {
    repository.update({ ...question, image_path: image, audio_path: audio });
    calls.length = 0;
};

describe("US-016/CA-1, CA-5 and CA-22 - An image is uploaded to a question", () => {
    it("returns the question with the path of the image, relative to the root of the hub, named after the question and the type", async () => {
        const uploaded = await service.upload(QUESTION_ID, "image", jpeg);

        expect(uploaded).toEqual({ ...question, image_path: IMAGE_PATH, last_updated_at: NOW });
    });

    it("writes the bytes in a file named <question uuid>-image.jpg", async () => {
        await service.upload(QUESTION_ID, "image", jpeg);

        expect(storage.write).toHaveBeenCalledExactlyOnceWith(`${QUESTION_ID}-image.jpg`, JPEG);
    });

    it("stores the path and the date of the update", async () => {
        await service.upload(QUESTION_ID, "image", jpeg);

        expect(repository.getById(QUESTION_ID)).toMatchObject({ image_path: IMAGE_PATH, audio_path: null, last_updated_at: NOW });
    });

    it("reports MEDIA_UPLOADED with the file, its type and its size", async () => {
        await service.upload(QUESTION_ID, "image", jpeg);

        expect(reporter.uploaded).toHaveBeenCalledExactlyOnceWith({ questionId: QUESTION_ID, mediaType: "image", filename: `${QUESTION_ID}-image.jpg`, mimeType: "image/jpeg", sizeBytes: JPEG.length });
        expect(reporter.replaced).not.toHaveBeenCalled();
    });
});

describe("US-016/CA-14a and CA-21a - The media of a question of the quiz of the active game are left as they are", () => {
    beforeEach(() => {
        vi.mocked(activeGame.isInActiveGame).mockImplementation(id => id === QUESTION_ID);
        hold(IMAGE_PATH, null);
    });

    it.each([
        ["an upload that replaces a media", () => service.upload(QUESTION_ID, "image", jpeg)],
        ["an upload that adds a media", () => service.upload(QUESTION_ID, "audio", wav)],
        ["a deletion", () => service.remove(QUESTION_ID, "image")]
    ])("refuses %s with a QuestionBeingPlayedError, and touches neither the disk nor the base", async (_case, change) => {
        await expect(change()).rejects.toThrow(QuestionBeingPlayedError);

        expect(calls).toEqual([]);
    });

    it("refuses first the deletion of a media that the question does not have with a MediaNotFoundError", async () => {
        await expect(service.remove(QUESTION_ID, "audio")).rejects.toThrow(MediaNotFoundError);
    });
});

describe("US-016/CA-2, CA-5 and CA-22 - An audio is uploaded to a question", () => {
    it("returns the question with the path of the audio, and the image left as it was", async () => {
        hold(IMAGE_PATH, null);

        const uploaded = await service.upload(QUESTION_ID, "audio", wav);

        expect(uploaded).toMatchObject({ image_path: IMAGE_PATH, audio_path: AUDIO_PATH, last_updated_at: NOW });
    });

    it("writes the bytes in a file named <question uuid>-audio.wav, and reports it", async () => {
        await service.upload(QUESTION_ID, "audio", wav);

        expect(storage.write).toHaveBeenCalledExactlyOnceWith(`${QUESTION_ID}-audio.wav`, WAV);
        expect(reporter.uploaded).toHaveBeenCalledExactlyOnceWith({ questionId: QUESTION_ID, mediaType: "audio", filename: `${QUESTION_ID}-audio.wav`, mimeType: "audio/wav", sizeBytes: WAV.length });
    });

    it("stores the path of the audio and keeps the image", async () => {
        hold(IMAGE_PATH, null);

        await service.upload(QUESTION_ID, "audio", wav);

        expect(repository.getById(QUESTION_ID)).toMatchObject({ image_path: IMAGE_PATH, audio_path: AUDIO_PATH });
    });
});

describe.each([
    ["image", "image_path", IMAGE_PATH, "CA-3", jpeg, AUDIO_PATH],
    ["audio", "audio_path", AUDIO_PATH, "CA-4", wav, IMAGE_PATH]
] as const)("US-016/%s - A %s that the question has is replaced by an upload", (type, field, path, ca, file, otherPath) => {
    const filename = path.slice("/uploads/questions/".length);
    const oldName = `${QUESTION_ID}-${type}.old`;
    const oldPath = `/uploads/questions/${oldName}`;

    it(`${ca} (decision #208): writes the new file in place of the old one of the same name, without removing it, then writes the path in the base`, async () => {
        hold(type === "image" ? path : otherPath, type === "audio" ? path : otherPath);

        await service.upload(QUESTION_ID, type, file);

        expect(calls).toEqual([`write ${filename}`, "update"]);
    });

    it(`${ca} (decision #208): refuses as the storage does when the new file cannot be written, and keeps the old file and the base, and reports nothing`, async () => {
        hold(type === "image" ? path : otherPath, type === "audio" ? path : otherPath);
        const refusal = new Error("ENOSPC: no space left on device");
        vi.mocked(storage.write).mockRejectedValue(refusal);

        await expect(service.upload(QUESTION_ID, type, file)).rejects.toBe(refusal);

        expect(storage.remove).not.toHaveBeenCalled();
        expect(repository.getById(QUESTION_ID)).toMatchObject({ [field]: path, last_updated_at: null });
        expect(reporter.uploaded).not.toHaveBeenCalled();
        expect(reporter.replaced).not.toHaveBeenCalled();
        expect(reporter.deleteFileError).not.toHaveBeenCalled();
    });

    it(`${ca}: updates ${field} and leaves the other path as it was`, async () => {
        hold(type === "image" ? path : otherPath, type === "audio" ? path : otherPath);

        const replaced = await service.upload(QUESTION_ID, type, file);

        expect(replaced).toMatchObject({ [field]: path, last_updated_at: NOW });
        expect(repository.getById(QUESTION_ID)).toMatchObject({ [field]: path, last_updated_at: NOW });
    });

    it(`${ca}: reports MEDIA_REPLACED with the old and the new file, and not MEDIA_UPLOADED`, async () => {
        hold(type === "image" ? path : otherPath, type === "audio" ? path : otherPath);

        await service.upload(QUESTION_ID, type, file);

        expect(reporter.replaced).toHaveBeenCalledExactlyOnceWith({ questionId: QUESTION_ID, mediaType: type, oldFilename: filename, newFilename: filename });
        expect(reporter.uploaded).not.toHaveBeenCalled();
    });

    it(`${ca} (decision #208): removes the file of the old path of another name once the new file is written, then writes the path in the base`, async () => {
        hold(type === "image" ? oldPath : null, type === "audio" ? oldPath : null);

        await service.upload(QUESTION_ID, type, file);

        expect(calls).toEqual([`write ${filename}`, `remove ${oldName}`, "update"]);
        expect(reporter.replaced).toHaveBeenCalledExactlyOnceWith({ questionId: QUESTION_ID, mediaType: type, oldFilename: oldName, newFilename: filename });
    });

    it(`${ca} (decision #208): keeps the old file of another name and the base, and reports nothing, when the new file cannot be written`, async () => {
        hold(type === "image" ? oldPath : null, type === "audio" ? oldPath : null);
        vi.mocked(storage.write).mockRejectedValue(new Error("ENOSPC: no space left on device"));

        await expect(service.upload(QUESTION_ID, type, file)).rejects.toThrow("ENOSPC");

        expect(storage.remove).not.toHaveBeenCalled();
        expect(repository.getById(QUESTION_ID)).toMatchObject({ [field]: oldPath, last_updated_at: null });
        expect(reporter.replaced).not.toHaveBeenCalled();
        expect(reporter.deleteFileError).not.toHaveBeenCalled();
    });

    it(`${ca}: goes on when the old file of another name cannot be removed, and reports MEDIA_DELETE_FILE_ERROR`, async () => {
        hold(type === "image" ? oldPath : null, type === "audio" ? oldPath : null);
        vi.mocked(storage.remove).mockRejectedValue(Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" }));

        const replaced = await service.upload(QUESTION_ID, type, file);

        expect(replaced).toMatchObject({ [field]: path });
        expect(storage.write).toHaveBeenCalledExactlyOnceWith(filename, file.content);
        expect(reporter.deleteFileError).toHaveBeenCalledExactlyOnceWith({ questionId: QUESTION_ID, mediaType: type, filename: oldName, error: "ENOENT: no such file or directory" });
        expect(reporter.replaced).toHaveBeenCalledOnce();
    });
});

describe("US-016/CA-9 and CA-10 (decision #194) - A file whose type does not fit the media is refused with INVALID_MEDIA_TYPE", () => {
    it.each([
        ["an image announced as audio/wav", "image", { mimeType: "audio/wav", content: JPEG }],
        ["an audio announced as image/jpeg", "audio", { mimeType: "image/jpeg", content: WAV }],
        ["an image announced as image/png", "image", { mimeType: "image/png", content: JPEG }],
        ["an audio announced as audio/mpeg", "audio", { mimeType: "audio/mpeg", content: WAV }],
        ["an image announced as audio/x-wav", "audio", { mimeType: "audio/x-wav", content: WAV }],
        ["an image without type", "image", { mimeType: "", content: JPEG }],
        ["an image announced as image/jpeg in capitals", "image", { mimeType: "IMAGE/JPEG", content: JPEG }],
        ["a WAV announced as image/jpeg for an image", "image", { mimeType: "image/jpeg", content: WAV }],
        ["a JPEG announced as audio/wav for an audio", "audio", { mimeType: "audio/wav", content: JPEG }],
        ["an image/jpeg whose bytes are those of a PNG", "image", { mimeType: "image/jpeg", content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) }],
        ["an empty image", "image", { mimeType: "image/jpeg", content: Buffer.alloc(0) }]
    ] as const)("refuses %s, and writes, stores and reports nothing", async (_name, type, file) => {
        await expect(service.upload(QUESTION_ID, type, file)).rejects.toBeInstanceOf(InvalidMediaTypeError);

        expect(storage.write).not.toHaveBeenCalled();
        expect(storage.remove).not.toHaveBeenCalled();
        expect(repository.getById(QUESTION_ID)).toEqual(question);
        expect(reporter.uploaded).not.toHaveBeenCalled();
    });

    it("keeps the file that the question has", async () => {
        hold(IMAGE_PATH, null);

        await expect(service.upload(QUESTION_ID, "image", { mimeType: "image/png", content: JPEG })).rejects.toBeInstanceOf(InvalidMediaTypeError);

        expect(storage.remove).not.toHaveBeenCalled();
        expect(repository.getById(QUESTION_ID)).toMatchObject({ image_path: IMAGE_PATH });
    });

    it("judges the type before the existence of the question", async () => {
        await expect(service.upload("019d6c17-1c08-7161-9358-fe4a116fa999", "image", { mimeType: "image/png", content: JPEG })).rejects.toBeInstanceOf(InvalidMediaTypeError);
    });
});

describe("US-016/CA-12 - A file is not uploaded to a question that does not exist", () => {
    it("refuses with a NotFoundError, and writes, stores and reports nothing", async () => {
        await expect(service.upload("019d6c17-1c08-7161-9358-fe4a116fa999", "image", jpeg)).rejects.toBeInstanceOf(NotFoundError);

        expect(storage.write).not.toHaveBeenCalled();
        expect(reporter.uploaded).not.toHaveBeenCalled();
    });
});

describe.each([
    ["image", "image_path", IMAGE_PATH, AUDIO_PATH, "CA-15", "CA-17"],
    ["audio", "audio_path", AUDIO_PATH, IMAGE_PATH, "CA-16", "CA-18"]
] as const)("US-016 - The %s of a question is deleted", (type, field, path, otherPath, caDeleted, caAbsent) => {
    const filename = path.slice("/uploads/questions/".length);
    const holdBoth = () => hold(type === "image" ? path : otherPath, type === "audio" ? path : otherPath);

    it(`${caDeleted}: removes the file of the path, then forgets the path in the base with a new date of update`, async () => {
        holdBoth();

        await service.remove(QUESTION_ID, type);

        expect(calls).toEqual([`remove ${filename}`, "update"]);
        expect(repository.getById(QUESTION_ID)).toMatchObject({ [field]: null, last_updated_at: NOW });
    });

    it(`${caDeleted}: keeps the other path`, async () => {
        holdBoth();

        await service.remove(QUESTION_ID, type);

        expect(repository.getById(QUESTION_ID)).toMatchObject({ [type === "image" ? "audio_path" : "image_path"]: otherPath });
    });

    it(`${caDeleted}: reports MEDIA_DELETED with the file`, async () => {
        holdBoth();

        await service.remove(QUESTION_ID, type);

        expect(reporter.deleted).toHaveBeenCalledExactlyOnceWith({ questionId: QUESTION_ID, mediaType: type, filename });
        expect(reporter.deleteFileError).not.toHaveBeenCalled();
    });

    it(`${caDeleted}: forgets the path and reports MEDIA_DELETE_FILE_ERROR when the file cannot be removed`, async () => {
        holdBoth();
        vi.mocked(storage.remove).mockRejectedValue(new Error("EACCES: permission denied"));

        await service.remove(QUESTION_ID, type);

        expect(repository.getById(QUESTION_ID)).toMatchObject({ [field]: null });
        expect(reporter.deleteFileError).toHaveBeenCalledExactlyOnceWith({ questionId: QUESTION_ID, mediaType: type, filename, error: "EACCES: permission denied" });
        expect(reporter.deleted).toHaveBeenCalledExactlyOnceWith({ questionId: QUESTION_ID, mediaType: type, filename });
    });

    it(`${caAbsent}: refuses a question that has no ${type} with a MediaNotFoundError, and removes and reports nothing`, async () => {
        hold(type === "image" ? null : otherPath, type === "audio" ? null : otherPath);

        await expect(service.remove(QUESTION_ID, type)).rejects.toBeInstanceOf(MediaNotFoundError);

        expect(storage.remove).not.toHaveBeenCalled();
        expect(reporter.deleted).not.toHaveBeenCalled();
        expect(repository.getById(QUESTION_ID)).toMatchObject({ last_updated_at: null });
    });
});

describe("US-016/CA-20 - A media is not deleted from a question that does not exist", () => {
    it.each(["image", "audio"] as const)("refuses the %s with a NotFoundError that is not the one of a missing media", async (type) => {
        const refused = service.remove("019d6c17-1c08-7161-9358-fe4a116fa999", type);

        await expect(refused).rejects.toBeInstanceOf(NotFoundError);
        await expect(refused).rejects.not.toBeInstanceOf(MediaNotFoundError);
    });
});

describe("US-005/CA-44b (decision #207) - The media of a deleted question are removed", () => {
    const IMAGE_FILE = `${QUESTION_ID}-image.jpg`;
    const AUDIO_FILE = `${QUESTION_ID}-audio.wav`;
    const deleted = (image: string | null, audio: string | null): Question => ({ ...question, image_path: image, audio_path: audio });

    it("removes the image and the audio from the disk, reports MEDIA_DELETED for each, and writes nothing in the base", async () => {
        await service.removeMediaOf(deleted(IMAGE_PATH, AUDIO_PATH));

        expect([...calls].sort()).toEqual([`remove ${AUDIO_FILE}`, `remove ${IMAGE_FILE}`]);
        expect(reporter.deleted).toHaveBeenCalledTimes(2);
        expect(reporter.deleted).toHaveBeenCalledWith({ questionId: QUESTION_ID, mediaType: "image", filename: IMAGE_FILE });
        expect(reporter.deleted).toHaveBeenCalledWith({ questionId: QUESTION_ID, mediaType: "audio", filename: AUDIO_FILE });
        expect(reporter.deleteFileError).not.toHaveBeenCalled();
    });

    it.each([
        ["image", IMAGE_PATH, null, IMAGE_FILE],
        ["audio", null, AUDIO_PATH, AUDIO_FILE]
    ] as const)("removes and reports only the %s when the question has no other media", async (type, image, audio, filename) => {
        await service.removeMediaOf(deleted(image, audio));

        expect(calls).toEqual([`remove ${filename}`]);
        expect(reporter.deleted).toHaveBeenCalledExactlyOnceWith({ questionId: QUESTION_ID, mediaType: type, filename });
    });

    it("touches no file and reports nothing for a question without media", async () => {
        await service.removeMediaOf(deleted(null, null));

        expect(storage.remove).not.toHaveBeenCalled();
        expect(reporter.deleted).not.toHaveBeenCalled();
        expect(reporter.deleteFileError).not.toHaveBeenCalled();
    });

    it("goes on when a file cannot be removed: reports MEDIA_DELETE_FILE_ERROR then MEDIA_DELETED for it, and removes the other", async () => {
        vi.mocked(storage.remove).mockImplementation((filename: string) => {
            calls.push(`remove ${filename}`);
            return filename === IMAGE_FILE ? Promise.reject(new Error("ENOENT: no such file or directory")) : Promise.resolve();
        });

        vi.mocked(reporter.deleteFileError).mockImplementation(file => { calls.push(`MEDIA_DELETE_FILE_ERROR ${file.filename}`); });
        vi.mocked(reporter.deleted).mockImplementation(file => { calls.push(`MEDIA_DELETED ${file.filename}`); });

        await service.removeMediaOf(deleted(IMAGE_PATH, AUDIO_PATH));

        expect(calls.filter(call => call.endsWith(IMAGE_FILE))).toEqual([`remove ${IMAGE_FILE}`, `MEDIA_DELETE_FILE_ERROR ${IMAGE_FILE}`, `MEDIA_DELETED ${IMAGE_FILE}`]);
        expect(calls.filter(call => call.endsWith(AUDIO_FILE))).toEqual([`remove ${AUDIO_FILE}`, `MEDIA_DELETED ${AUDIO_FILE}`]);
        expect(reporter.deleteFileError).toHaveBeenCalledExactlyOnceWith({ questionId: QUESTION_ID, mediaType: "image", filename: IMAGE_FILE, error: "ENOENT: no such file or directory" });
        expect(reporter.deleted).toHaveBeenCalledWith({ questionId: QUESTION_ID, mediaType: "image", filename: IMAGE_FILE });
    });
});
