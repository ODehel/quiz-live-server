import pino from "pino";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PinoSoundReporter } from "./pino-sound-reporter";

const SOUND_ID = "019d9a00-0000-7000-8000-000000000001";
const FILENAME = `${SOUND_ID}.wav`;

describe("US-017 (logging) - PinoSoundReporter writes the structured events of the jingles", () => {
    let logger: Pick<pino.Logger, "info" | "warn">;
    let reporter: PinoSoundReporter;

    beforeEach(() => {
        logger = { info: vi.fn(), warn: vi.fn() };
        reporter = new PinoSoundReporter(logger);
    });

    it("reports SOUND_UPLOADED at INFO with the jingle, its name, its file and its size", () => {
        reporter.uploaded({ soundId: SOUND_ID, name: "Générique intro", filename: FILENAME, sizeBytes: 2048 });

        expect(logger.info).toHaveBeenCalledExactlyOnceWith({ event: "SOUND_UPLOADED", sound_id: SOUND_ID, name: "Générique intro", filename: FILENAME, size_bytes: 2048 });
        expect(logger.warn).not.toHaveBeenCalled();
    });

    it("reports SOUND_DELETED at INFO with the jingle, its name and its file", () => {
        reporter.deleted({ soundId: SOUND_ID, name: "Générique intro", filename: FILENAME });

        expect(logger.info).toHaveBeenCalledExactlyOnceWith({ event: "SOUND_DELETED", sound_id: SOUND_ID, name: "Générique intro", filename: FILENAME });
        expect(logger.warn).not.toHaveBeenCalled();
    });

    it("reports SOUND_DELETE_FILE_ERROR at WARN with the jingle, its file and the error", () => {
        reporter.deleteFileError({ soundId: SOUND_ID, filename: FILENAME, error: "ENOENT: no such file or directory" });

        expect(logger.warn).toHaveBeenCalledExactlyOnceWith({ event: "SOUND_DELETE_FILE_ERROR", sound_id: SOUND_ID, filename: FILENAME, error: "ENOENT: no such file or directory" });
        expect(logger.info).not.toHaveBeenCalled();
    });
});
