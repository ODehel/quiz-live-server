import { ConnectionRegistry } from "./connection-registry";
import { WsEventReporter } from "./ws-event-reporter.interface";

// The jingles that the master plays on the buzzers (US-017): the url of the file goes to the buzzers, never to the admin.
export class JinglePlayer {
    constructor(private readonly registry: ConnectionRegistry, private readonly reporter: Pick<WsEventReporter, "soundPlayed" | "soundNoTargets" | "soundTargetNotConnected" | "soundSendFailed">) { }

    play(soundId: string, url: string, _usernames: string[]): void {
        const message = JSON.stringify({ type: "play_sound_url", sound_id: soundId, url });
        const buzzers = this.registry.players();
        buzzers.forEach(buzzer => buzzer.ws.send(message));
        if (buzzers.length === 0) {
            this.reporter.soundNoTargets({ sound_id: soundId });
        } else {
            this.reporter.soundPlayed({ sound_id: soundId, targets_requested: 0, targets_reached: buzzers.length });
        }
    }
}
