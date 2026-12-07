import pino from "pino";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PinoMediaReporter } from "./pino-media-reporter";

const QUESTION_ID = "019d6c17-1c08-7161-9358-fe4a116fa388";

describe("US-016 (logging) - PinoMediaReporter writes the structured events of the media", () => {
    let logger: Pick<pino.Logger, "info" | "warn">;
    let reporter: PinoMediaReporter;

    beforeEach(() => {
        logger = { info: vi.fn(), warn: vi.fn() };
        reporter = new PinoMediaReporter(logger);
    });

    it("reports MEDIA_UPLOADED at INFO with the question, the type, the file, the MIME type and the size", () => {
        reporter.uploaded({ questionId: QUESTION_ID, mediaType: "image", filename: `${QUESTION_ID}-image.jpg`, mimeType: "image/jpeg", sizeBytes: 2048 });

        expect(logger.info).toHaveBeenCalledExactlyOnceWith({ event: "MEDIA_UPLOADED", question_id: QUESTION_ID, media_type: "image", filename: `${QUESTION_ID}-image.jpg`, mime_type: "image/jpeg", size_bytes: 2048 });
        expect(logger.warn).not.toHaveBeenCalled();
    });

    it("reports MEDIA_REPLACED at INFO with the question, the type, the old file and the new one", () => {
        reporter.replaced({ questionId: QUESTION_ID, mediaType: "audio", oldFilename: "old.wav", newFilename: `${QUESTION_ID}-audio.wav` });

        expect(logger.info).toHaveBeenCalledExactlyOnceWith({ event: "MEDIA_REPLACED", question_id: QUESTION_ID, media_type: "audio", old_filename: "old.wav", new_filename: `${QUESTION_ID}-audio.wav` });
        expect(logger.warn).not.toHaveBeenCalled();
    });

    it("reports MEDIA_DELETED at INFO with the question, the type and the file", () => {
        reporter.deleted({ questionId: QUESTION_ID, mediaType: "image", filename: `${QUESTION_ID}-image.jpg` });

        expect(logger.info).toHaveBeenCalledExactlyOnceWith({ event: "MEDIA_DELETED", question_id: QUESTION_ID, media_type: "image", filename: `${QUESTION_ID}-image.jpg` });
        expect(logger.warn).not.toHaveBeenCalled();
    });

    it("reports MEDIA_DELETE_FILE_ERROR at WARN with the question, the type, the file and the error", () => {
        reporter.deleteFileError({ questionId: QUESTION_ID, mediaType: "audio", filename: `${QUESTION_ID}-audio.wav`, error: "ENOENT: no such file or directory" });

        expect(logger.warn).toHaveBeenCalledExactlyOnceWith({ event: "MEDIA_DELETE_FILE_ERROR", question_id: QUESTION_ID, media_type: "audio", filename: `${QUESTION_ID}-audio.wav`, error: "ENOENT: no such file or directory" });
        expect(logger.info).not.toHaveBeenCalled();
    });
});
