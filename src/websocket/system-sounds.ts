import { ConnectionRegistry } from "./connection-registry";
import { WsEventReporter } from "./ws-event-reporter.interface";

export type SystemSoundId = "BUZZ_PRESSED" | "BUZZ_LOCKED" | "BUZZ_INVALIDATED" | "CORRECT_ANSWER" | "WRONG_ANSWER" | "TIMER_END" | "GAME_START" | "GAME_END" | "WAITING" | "SUSPENSE";

type Buzzer = ReturnType<ConnectionRegistry["players"]>[number];

// The sounds that the server plays on the buzzers on its own, on the events of a game (US-018): a message after the message of the event, never to the admin.
export class SystemSounds {
    constructor(private readonly registry: ConnectionRegistry, private readonly reporter: Pick<WsEventReporter, "systemSoundSent" | "systemSoundNoTargets" | "systemSoundSendFailed">) { }

    // The buzzer with that subject is sent the sound when it is connected; nothing is sent, and nothing is replayed later, when it is not or when no buzzer is assigned.
    toBuzzer(sub: string | null, soundId: SystemSoundId): void {
        this.play(soundId, this.registry.players().filter(player => player.sub === sub));
    }

    // Every buzzer connected is sent the sound, but the ones whose subjects are given.
    toBuzzers(soundId: SystemSoundId, exceptSubs?: string[]): void {
        this.play(soundId, this.registry.players().filter(player => !exceptSubs?.includes(player.sub)));
    }

    private play(soundId: SystemSoundId, targets: Buzzer[]): void {
        const message = JSON.stringify({ type: "play_system_sound", sound_id: soundId });
        const reached = targets.filter(player => this.send(player, soundId, message));
        if (targets.length === 0) {
            this.reporter.systemSoundNoTargets({ sound_id: soundId, trigger: "auto" });
        } else {
            this.reporter.systemSoundSent({ sound_id: soundId, trigger: "auto", targets_reached: reached.length });
        }
    }

    // The event that the sound goes with is told already: a buzzer that cannot be sent the sound is reported, and nothing is thrown.
    private send(player: Buzzer, soundId: SystemSoundId, message: string): boolean {
        try {
            player.ws.send(message);
            return true;
        } catch (error) {
            this.reporter.systemSoundSendFailed({ sound_id: soundId, username: player.username, error: error instanceof Error ? error.message : String(error) });
            return false;
        }
    }
}
