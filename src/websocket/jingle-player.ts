import { deliver } from "./buzzer-delivery";
import { ConnectionRegistry } from "./connection-registry";
import { WsEventReporter } from "./ws-event-reporter.interface";

// The jingles that the master plays on the buzzers (US-017): the url of the file goes to the buzzers, never to the admin.
export class JinglePlayer {
    constructor(private readonly registry: ConnectionRegistry, private readonly reporter: Pick<WsEventReporter, "soundPlayed" | "soundNoTargets" | "soundTargetNotConnected" | "soundSendFailed">) { }

    play(soundId: string, url: string, usernames: string[]): void {
        const buzzers = this.registry.players();
        [...new Set(usernames)]
            .filter(username => !buzzers.some(buzzer => buzzer.username === username))
            .forEach(username => this.reporter.soundTargetNotConnected({ sound_id: soundId, username }));
        const targets = usernames.length === 0 ? buzzers : buzzers.filter(buzzer => usernames.includes(buzzer.username));
        deliver(targets, JSON.stringify({ type: "play_sound_url", sound_id: soundId, url }), {
            sendFailed: (username, error) => this.reporter.soundSendFailed({ sound_id: soundId, username, error }),
            sent: targetsReached => this.reporter.soundPlayed({ sound_id: soundId, targets_requested: new Set(usernames).size, targets_reached: targetsReached }),
            noTargets: () => this.reporter.soundNoTargets({ sound_id: soundId })
        });
    }
}
