import { ConnectionRegistry } from "./connection-registry";
import { WsEventReporter } from "./ws-event-reporter.interface";

export type SystemSoundId = "TIMER_END";

// The sounds that the server plays on the buzzers on its own, on the events of a game (US-018): a message after the message of the event, never to the admin.
export class SystemSounds {
    constructor(private readonly registry: ConnectionRegistry, private readonly reporter: Pick<WsEventReporter, "systemSoundSent" | "systemSoundNoTargets" | "systemSoundSendFailed">) { }

    toBuzzers(soundId: SystemSoundId, exceptSubs: string[] = []): void {
        const message = JSON.stringify({ type: "play_system_sound", sound_id: soundId });
        this.registry.players().filter(player => !exceptSubs.includes(player.sub)).forEach(player => player.ws.send(message));
    }
}
