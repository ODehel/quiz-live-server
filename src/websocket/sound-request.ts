// The fields of a message of the master that plays a sound, a system sound or a jingle: the sound and the usernames to play it on (none for every buzzer),
// or the field to refuse.
export type SoundFields =
    | { kind: "fields", soundId: string, usernames: string[] }
    | { kind: "invalid_field", field: "sound_id" | "targets" };

const isMistypedSoundId = (soundId: unknown) => soundId !== undefined && typeof soundId !== "string";

const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === "string");

// A field of the wrong type is refused before a sound_id that is missing (decision #10), sound_id before targets.
export function readSoundFields(soundId: unknown, targets: unknown): SoundFields {
    if (isMistypedSoundId(soundId)) {
        return { kind: "invalid_field", field: "sound_id" };
    }
    if (targets !== undefined && !isStringArray(targets)) {
        return { kind: "invalid_field", field: "targets" };
    }
    if (typeof soundId !== "string" || soundId === "") {
        return { kind: "invalid_field", field: "sound_id" };
    }
    return { kind: "fields", soundId, usernames: isStringArray(targets) ? targets : [] };
}
