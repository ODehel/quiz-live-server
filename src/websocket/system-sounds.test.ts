import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "./connection-registry";
import { SystemSounds } from "./system-sounds";
import { WsEventReporter } from "./ws-event-reporter.interface";

let registry: ConnectionRegistry;
let reporter: Pick<WsEventReporter, "systemSoundSent" | "systemSoundNoTargets" | "systemSoundSendFailed">;
let sounds: SystemSounds;

beforeEach(() => {
    registry = new ConnectionRegistry({ now: () => new Date("2026-12-06T10:00:00Z") });
    reporter = { systemSoundSent: vi.fn(), systemSoundNoTargets: vi.fn(), systemSoundSendFailed: vi.fn() };
    sounds = new SystemSounds(registry, reporter);
});

function connect(sub: string, role: UserRole, send = vi.fn()): ReturnType<typeof vi.fn> {
    registry.register(sub, { send } as unknown as WebSocket, { id: `id-${sub}`, username: `user-${sub}`, role });
    return send;
}

const soundMessage = (soundId: string) => JSON.stringify({ type: "play_system_sound", sound_id: soundId });

describe("US-018/CA-6, CA-7 and CA-8 - SystemSounds.toBuzzers(soundId) plays a sound on every buzzer connected", () => {
    it("should send play_system_sound with the sound to each buzzer connected, and nothing to the admin", () => {
        const first = connect("A", UserRole.PLAYER);
        const admin = connect("admin", UserRole.ADMIN);
        const second = connect("B", UserRole.PLAYER);

        sounds.toBuzzers("TIMER_END");

        expect(first).toHaveBeenCalledExactlyOnceWith(soundMessage("TIMER_END"));
        expect(second).toHaveBeenCalledExactlyOnceWith(soundMessage("TIMER_END"));
        expect(admin).not.toHaveBeenCalled();
    });
});

describe("US-018/CA-2 - SystemSounds.toBuzzers(soundId, exceptSubs) leaves out the buzzers whose subjects are given", () => {
    it("should send the sound to the other buzzers connected only", () => {
        const buzzing = connect("A", UserRole.PLAYER);
        const other = connect("B", UserRole.PLAYER);

        sounds.toBuzzers("TIMER_END", ["A"]);

        expect(buzzing).not.toHaveBeenCalled();
        expect(other).toHaveBeenCalledExactlyOnceWith(soundMessage("TIMER_END"));
    });
});

describe("US-018/CA-1, CA-3, CA-4 and CA-5 - SystemSounds.toBuzzer(sub, soundId) plays a sound on one buzzer", () => {
    it("should send the sound to the buzzer of the subject only", () => {
        const target = connect("A", UserRole.PLAYER);
        const other = connect("B", UserRole.PLAYER);

        sounds.toBuzzer("A", "BUZZ_PRESSED");

        expect(target).toHaveBeenCalledExactlyOnceWith(soundMessage("BUZZ_PRESSED"));
        expect(other).not.toHaveBeenCalled();
    });
});
