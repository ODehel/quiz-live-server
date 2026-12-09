import { ConnectionRegistry } from "./connection-registry";
import { WsEventReporter } from "./ws-event-reporter.interface";

type Buzzer = ReturnType<ConnectionRegistry["players"]>[number];

// The jingles that the master plays on the buzzers (US-017): the url of the file goes to the buzzers, never to the admin.
export class JinglePlayer {
    constructor(private readonly registry: ConnectionRegistry, private readonly reporter: Pick<WsEventReporter, "soundPlayed" | "soundNoTargets" | "soundTargetNotConnected" | "soundSendFailed">) { }

    play(soundId: string, url: string, _usernames: string[]): void {
        const message = JSON.stringify({ type: "play_sound_url", sound_id: soundId, url });
        const buzzers = this.registry.players();
        const reached = buzzers.filter(buzzer => this.send(buzzer, soundId, message));
        if (buzzers.length === 0) {
            this.reporter.soundNoTargets({ sound_id: soundId });
        } else {
            this.reporter.soundPlayed({ sound_id: soundId, targets_requested: 0, targets_reached: reached.length });
        }
    }

    private send(buzzer: Buzzer, soundId: string, message: string): boolean {
        try {
            buzzer.ws.send(message);
            return true;
        } catch (error) {
            this.reporter.soundSendFailed({ sound_id: soundId, username: buzzer.username, error: error instanceof Error ? error.message : String(error) });
            return false;
        }
    }
}
