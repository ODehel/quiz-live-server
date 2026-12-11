import { Clock } from "../common/clock.interface";
import { InvalidMediaTypeError } from "../common/invalid-media-type-error";
import { isOfFormat, UploadedMedia, WAV_FORMAT } from "../common/media-formats";
import { MediaStorage } from "../common/media-storage.interface";
import { NotFoundError } from "../common/not-found-error";
import { paginate } from "../common/paginate";
import { Pagination } from "../common/pagination.interface";
import { UuidGenerator } from "../common/uuid-generator.interface";
import { SoundAlreadyExistsError } from "./sound-already-exists-error";
import { SoundReporter } from "./sound-reporter.interface";
import { SoundRepository } from "./sound-repository.interface";
import { SoundService } from "./sound-service.interface";
import { Sound, StoredSound } from "./sound.interface";
import { soundFilename, soundUrl } from "./sound-file";

const withUrl = (sound: StoredSound): Sound => ({ ...sound, url: soundUrl(sound.filename) });

export class DefaultSoundService implements SoundService {
    constructor(private clock: Clock, private uuidGenerator: UuidGenerator, private soundRepository: SoundRepository, private storage: MediaStorage, private reporter: SoundReporter) {
    }

    // The format, then the name (US-017, order of the checks): nothing is written on the disk before the name is known to be free.
    // The file is written before the row: a name taken meanwhile by another upload is refused at the insertion, and the file removed (#205), as on any other refusal of the database (#209).
    async upload(name: string, file: UploadedMedia): Promise<Sound> {
        if (!isOfFormat(file, WAV_FORMAT)) {
            throw new InvalidMediaTypeError();
        }
        if (this.soundRepository.isNameTaken(name)) {
            throw new SoundAlreadyExistsError();
        }

        const id = this.uuidGenerator.generate();
        const sound: StoredSound = { id, name, filename: soundFilename(id), created_at: this.clock.now().toISOString() };

        await this.storage.write(sound.filename, file.content);
        await this.insertOrRemoveFile(sound);
        this.reporter.uploaded({ soundId: id, name, filename: sound.filename, sizeBytes: file.content.length });

        return withUrl(sound);
    }

    getById(id: string): Sound {
        return withUrl(this.getStored(id));
    }

    getAll(page: number, limit: number): Pagination<Sound> {
        return paginate({ getAll: (pageAsked, limitAsked) => this.soundRepository.getAll(pageAsked, limitAsked).map(withUrl), count: () => this.soundRepository.count() }, page, limit);
    }

    async remove(id: string): Promise<void> {
        const sound = this.getStored(id);

        await this.removeFile(sound);
        this.soundRepository.delete(id);
        this.reporter.deleted({ soundId: id, name: sound.name, filename: sound.filename });
    }

    // A refused insertion removes the file written: a name taken (#205) is refused with SoundAlreadyExistsError, any other refusal of the database rethrown unchanged (#209).
    private async insertOrRemoveFile(sound: StoredSound): Promise<void> {
        try {
            if (!this.soundRepository.insert(sound)) {
                throw new SoundAlreadyExistsError();
            }
        } catch (error) {
            await this.removeFile(sound);
            throw error;
        }
    }

    // A file that cannot be removed (already absent, for instance) stops neither the deletion (US-017/CA-21) nor the refusal of an insertion (#205, #209): it is reported.
    private async removeFile(sound: StoredSound): Promise<void> {
        try {
            await this.storage.remove(sound.filename);
        } catch (error) {
            this.reporter.deleteFileError({ soundId: sound.id, filename: sound.filename, error: error instanceof Error ? error.message : String(error) });
        }
    }

    private getStored(id: string): StoredSound {
        const sound = this.soundRepository.getById(id);

        if (sound === undefined) {
            throw new NotFoundError();
        }

        return sound;
    }
}
