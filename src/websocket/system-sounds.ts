import { ConnectionRegistry } from "./connection-registry";
import { WsEventReporter } from "./ws-event-reporter.interface";

export type SystemSoundId = "BUZZ_PRESSED" | "BUZZ_LOCKED" | "BUZZ_INVALIDATED" | "CORRECT_ANSWER" | "WRONG_ANSWER" | "TIMER_END" | "GAME_START" | "GAME_END";

// The sounds that the server plays on the buzzers on its own, on the events of a game (US-018): a message after the message of the event, never to the admin.
export class SystemSounds {
    constructor(private readonly registry: ConnectionRegistry, private readonly reporter: Pick<WsEventReporter, "systemSoundSent" | "systemSoundNoTargets" | "systemSoundSendFailed">) { }

    toBuzzer(sub: string, soundId: SystemSoundId): void {
        const message = JSON.stringify({ type: "play_system_sound", sound_id: soundId });
        this.registry.players().filter(player => player.sub === sub).forEach(player => player.ws.send(message));
    }

    toBuzzers(soundId: SystemSoundId, exceptSubs: string[] = []): void {
        const message = JSON.stringify({ type: "play_system_sound", sound_id: soundId });
        this.registry.players().filter(player => !exceptSubs.includes(player.sub)).forEach(player => player.ws.send(message));
    }
}
