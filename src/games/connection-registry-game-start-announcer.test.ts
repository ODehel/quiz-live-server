import { beforeEach, describe, expect, it, vi } from "vitest";
import { connectTo, newRegistry, newSystemSoundReporter, SystemSoundReporter } from "../test-support/system-sound-buzzers";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "../websocket/connection-registry";
import { SystemSounds } from "../websocket/system-sounds";
import { ConnectionRegistryGameStartAnnouncer } from "./connection-registry-game-start-announcer";

const ANNOUNCEMENT = { quiz_name: "Culture générale", question_count: 10, player_count: 4 };

let registry: ConnectionRegistry;
let reporter: SystemSoundReporter;
let announcer: ConnectionRegistryGameStartAnnouncer;

beforeEach(() => {
    registry = newRegistry();
    reporter = newSystemSoundReporter();
    announcer = new ConnectionRegistryGameStartAnnouncer(registry, new SystemSounds(registry, reporter));
});

const connect = (sub: string, role: UserRole, send = vi.fn()) => connectTo(registry, sub, role, send);

describe("US-010/CA-69 - ConnectionRegistryGameStartAnnouncer.announce(announcement) tells the buzzers connected that the game starts", () => {
    it("should send game_started with the quiz, the question count and the participant count to each buzzer connected, and nothing to the admin", () => {
        const first = connect("A", UserRole.PLAYER);
        const admin = connect("admin", UserRole.ADMIN);
        const second = connect("B", UserRole.PLAYER);

        announcer.announce(ANNOUNCEMENT);

        const expected = JSON.stringify({ type: "game_started", ...ANNOUNCEMENT });
        expect(first).toHaveBeenNthCalledWith(1, expected);
        expect(second).toHaveBeenNthCalledWith(1, expected);
        expect(admin).not.toHaveBeenCalled();
    });
});

describe("US-018/CA-7 - ConnectionRegistryGameStartAnnouncer.announce(announcement) plays GAME_START after game_started", () => {
    it("should send play_system_sound with GAME_START, after game_started, to each buzzer connected, and nothing to the admin", () => {
        const first = connect("A", UserRole.PLAYER);
        const admin = connect("admin", UserRole.ADMIN);
        const second = connect("B", UserRole.PLAYER);

        announcer.announce(ANNOUNCEMENT);

        const messages = [JSON.stringify({ type: "game_started", ...ANNOUNCEMENT }), JSON.stringify({ type: "play_system_sound", sound_id: "GAME_START" })];
        expect(first.mock.calls).toEqual([[messages[0]], [messages[1]]]);
        expect(second.mock.calls).toEqual([[messages[0]], [messages[1]]]);
        expect(admin).not.toHaveBeenCalled();
        expect(reporter.systemSoundSent).toHaveBeenCalledExactlyOnceWith({ sound_id: "GAME_START", trigger: "auto", targets_reached: 2 });
    });

    it("should not throw, and report that there is no target, when no buzzer is connected", () => {
        connect("admin", UserRole.ADMIN);

        expect(() => announcer.announce(ANNOUNCEMENT)).not.toThrow();
        expect(reporter.systemSoundNoTargets).toHaveBeenCalledExactlyOnceWith({ sound_id: "GAME_START", trigger: "auto" });
    });
});

describe("US-010/CA-69 - A buzzer that cannot be told does not fail the start of the game, which is written already", () => {
    it("should not throw, and tell the other buzzers, when the send to one buzzer fails", () => {
        connect("A", UserRole.PLAYER, vi.fn(() => { throw new Error("socket broken"); }));
        const healthy = connect("B", UserRole.PLAYER);

        expect(() => announcer.announce(ANNOUNCEMENT)).not.toThrow();
        expect(healthy).toHaveBeenNthCalledWith(1, JSON.stringify({ type: "game_started", ...ANNOUNCEMENT }));
    });
});
