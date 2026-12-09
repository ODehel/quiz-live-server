import pino from "pino";
import { MediaFile, MediaReporter, ReplacedMediaFile, UnremovedMediaFile, UploadedMediaFile } from "./media-reporter.interface";

export class PinoMediaReporter implements MediaReporter {
    constructor(private logger: Pick<pino.Logger, 'info' | 'warn'>) {
    }

    uploaded(file: UploadedMediaFile): void {
        this.logger.info({ event: "MEDIA_UPLOADED", question_id: file.questionId, media_type: file.mediaType, filename: file.filename, mime_type: file.mimeType, size_bytes: file.sizeBytes });
    }

    replaced(file: ReplacedMediaFile): void {
        this.logger.info({ event: "MEDIA_REPLACED", question_id: file.questionId, media_type: file.mediaType, old_filename: file.oldFilename, new_filename: file.newFilename });
    }

    deleted(file: MediaFile): void {
        this.logger.info({ event: "MEDIA_DELETED", question_id: file.questionId, media_type: file.mediaType, filename: file.filename });
    }

    deleteFileError(file: UnremovedMediaFile): void {
        this.logger.warn({ event: "MEDIA_DELETE_FILE_ERROR", question_id: file.questionId, media_type: file.mediaType, filename: file.filename, error: file.error });
    }
}
