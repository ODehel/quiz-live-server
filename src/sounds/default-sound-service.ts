import { Clock } from "../common/clock.interface";
import { InvalidMediaTypeError } from "../common/invalid-media-type-error";
import { isOfFormat, UploadedMedia, WAV_FORMAT } from "../common/media-formats";
import { MediaStorage } from "../common/media-storage.interface";
import { UuidGenerator } from "../common/uuid-generator.interface";
import { SoundAlreadyExistsError } from "./sound-already-exists-error";
import { SoundReporter } from "./sound-reporter.interface";
import { SoundRepository } from "./sound-repository.interface";
import { Sound, StoredSound } from "./sound.interface";

const URL_PATH = '/uploads/sounds/';

const withUrl = (sound: StoredSound): Sound => ({ ...sound, url: URL_PATH + sound.filename });

export class DefaultSoundService {
    constructor(private clock: Clock, private uuidGenerator: UuidGenerator, private soundRepository: SoundRepository, private storage: MediaStorage, private reporter: SoundReporter) {
    }

    // The format, then the name (US-017, order of the checks): nothing is written on the disk before the name is known to be free.
    async upload(name: string, file: UploadedMedia): Promise<Sound> {
        if (!isOfFormat(file, WAV_FORMAT)) {
            throw new InvalidMediaTypeError();
        }
        if (this.soundRepository.isNameTaken(name)) {
            throw new SoundAlreadyExistsError();
        }

        const id = this.uuidGenerator.generate();
        const sound: StoredSound = { id, name, filename: `${id}.${WAV_FORMAT.extension}`, created_at: this.clock.now().toISOString() };

        await this.storage.write(sound.filename, file.content);
        this.soundRepository.insert(sound);
        this.reporter.uploaded({ soundId: id, name, filename: sound.filename, sizeBytes: file.content.length });

        return withUrl(sound);
    }
}
