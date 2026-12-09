import pino from "pino";
import { SoundFile, SoundReporter, UnremovedSoundFile, UploadedSoundFile } from "./sound-reporter.interface";

export class PinoSoundReporter implements SoundReporter {
    constructor(private logger: Pick<pino.Logger, 'info' | 'warn'>) {
    }

    uploaded(file: UploadedSoundFile): void {
        this.logger.info({ event: "SOUND_UPLOADED", sound_id: file.soundId, name: file.name, filename: file.filename, size_bytes: file.sizeBytes });
    }

    deleted(file: SoundFile): void {
        this.logger.info({ event: "SOUND_DELETED", sound_id: file.soundId, name: file.name, filename: file.filename });
    }

    deleteFileError(file: UnremovedSoundFile): void {
        this.logger.warn({ event: "SOUND_DELETE_FILE_ERROR", sound_id: file.soundId, filename: file.filename, error: file.error });
    }
}
