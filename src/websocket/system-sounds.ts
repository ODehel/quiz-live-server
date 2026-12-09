import { Buzzer, deliver } from "./buzzer-delivery";
import { ConnectionRegistry } from "./connection-registry";
import { SystemSoundTrigger, WsEventReporter } from "./ws-event-reporter.interface";

// The catalogue of the system sounds (US-018): the ones that the server plays on the events of a game, and the ones that only the master triggers.
const SYSTEM_SOUND_IDS = ["BUZZ_PRESSED", "BUZZ_LOCKED", "BUZZ_INVALIDATED", "CORRECT_ANSWER", "WRONG_ANSWER", "TIMER_END", "GAME_START", "GAME_END", "WAITING", "SUSPENSE"] as const;

export type SystemSoundId = typeof SYSTEM_SOUND_IDS[number];

// What the master asked for, read from the fields of its message: the sound and the usernames to play it on (none for every buzzer), or the field to refuse.
export type SoundRequest =
    | { kind: "valid", soundId: SystemSoundId, usernames: string[] }
    | { kind: "invalid_field", field: "sound_id" | "targets" }
    | { kind: "unknown_sound" };

const isSystemSoundId = (value: string): value is SystemSoundId => SYSTEM_SOUND_IDS.some(id => id === value);

const isMistypedSoundId = (soundId: unknown) => soundId !== undefined && typeof soundId !== "string";

const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === "string");

// A field of the wrong type is refused before a sound_id that is missing or unknown (decision #10), sound_id before targets.
export function parseSoundRequest(soundId: unknown, targets: unknown): SoundRequest {
    if (isMistypedSoundId(soundId)) {
        return { kind: "invalid_field", field: "sound_id" };
    }
    if (targets !== undefined && !isStringArray(targets)) {
        return { kind: "invalid_field", field: "targets" };
    }
    if (typeof soundId !== "string" || soundId === "") {
        return { kind: "invalid_field", field: "sound_id" };
    }
    return isSystemSoundId(soundId) ? { kind: "valid", soundId, usernames: isStringArray(targets) ? targets : [] } : { kind: "unknown_sound" };
}

// The sounds that the server plays on the buzzers on its own, on the events of a game (US-018): a message after the message of the event, never to the admin.
export class SystemSounds {
    constructor(private readonly registry: ConnectionRegistry, private readonly reporter: Pick<WsEventReporter, "systemSoundSent" | "systemSoundNoTargets" | "systemSoundSendFailed" | "systemSoundTargetNotConnected">) { }

    // The buzzer with that subject is sent the sound when it is connected; nothing is sent, and nothing is replayed later, when it is not or when no buzzer is assigned.
    toBuzzer(sub: string | null, soundId: SystemSoundId): void {
        this.play(soundId, this.registry.players().filter(player => player.sub === sub));
    }

    // Every buzzer connected is sent the sound, but the ones whose subjects are given.
    toBuzzers(soundId: SystemSoundId, exceptSubs?: string[]): void {
        this.play(soundId, this.registry.players().filter(player => !exceptSubs?.includes(player.sub)));
    }

    // The master asks for the sound: every buzzer connected is sent it when no username is given, else the buzzers connected that the usernames name, once each.
    // A username that is no buzzer connected (the admin's, or an unknown one) is reported, once; the others are sent the sound.
    requested(soundId: SystemSoundId, usernames: string[]): void {
        if (usernames.length === 0) {
            this.play(soundId, this.registry.players(), "manual");
            return;
        }
        const buzzers = this.registry.players();
        [...new Set(usernames)]
            .filter(username => !buzzers.some(buzzer => buzzer.username === username))
            .forEach(username => this.reporter.systemSoundTargetNotConnected({ sound_id: soundId, username }));
        this.play(soundId, buzzers.filter(buzzer => usernames.includes(buzzer.username)), "manual");
    }

    private play(soundId: SystemSoundId, targets: Buzzer[], trigger: SystemSoundTrigger["trigger"] = "auto"): void {
        deliver(targets, JSON.stringify({ type: "play_system_sound", sound_id: soundId }), {
            sendFailed: (username, error) => this.reporter.systemSoundSendFailed({ sound_id: soundId, username, error }),
            sent: targetsReached => this.reporter.systemSoundSent({ sound_id: soundId, trigger, targets_reached: targetsReached }),
            noTargets: () => this.reporter.systemSoundNoTargets({ sound_id: soundId, trigger })
        });
    }
}
