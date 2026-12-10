import { JinglePaths } from "../websocket/jingle-paths.interface";
import { SoundRepository } from "./sound-repository.interface";
import { soundUrl } from "./sound-file";

// The jingles that the master may play are the ones in the database, whatever is on the disk (US-017/CA-25).
export class SoundRepositoryJinglePaths implements JinglePaths {
    constructor(private readonly repository: SoundRepository) { }

    pathOf(soundId: string): string | undefined {
        const sound = this.repository.getById(soundId);
        return sound === undefined ? undefined : soundUrl(sound.filename);
    }
}
