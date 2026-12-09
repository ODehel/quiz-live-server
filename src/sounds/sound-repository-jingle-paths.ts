import { JinglePaths } from "../websocket/jingle-paths.interface";
import { SoundRepository } from "./sound-repository.interface";

export class SoundRepositoryJinglePaths implements JinglePaths {
    constructor(private readonly repository: SoundRepository) { }

    pathOf(soundId: string): string | undefined {
        return '/uploads/sounds/' + (this.repository.getById(soundId) as { filename: string }).filename;
    }
}
