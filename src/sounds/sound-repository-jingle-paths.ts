import { JinglePaths } from "../websocket/jingle-paths.interface";
import { SoundRepository } from "./sound-repository.interface";

export class SoundRepositoryJinglePaths implements JinglePaths {
    constructor(private readonly repository: SoundRepository) { }

    pathOf(soundId: string): string | undefined {
        const sound = this.repository.getById(soundId);
        return sound === undefined ? undefined : '/uploads/sounds/' + sound.filename;
    }
}
