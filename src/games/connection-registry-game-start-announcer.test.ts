import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "../websocket/connection-registry";
import { ConnectionRegistryGameStartAnnouncer } from "./connection-registry-game-start-announcer";

const ANNOUNCEMENT = { quiz_name: "Culture générale", question_count: 10, player_count: 4 };

let registry: ConnectionRegistry;
let announcer: ConnectionRegistryGameStartAnnouncer;

beforeEach(() => {
    registry = new ConnectionRegistry({ now: () => new Date("2026-12-06T10:00:00Z") });
    announcer = new ConnectionRegistryGameStartAnnouncer(registry);
});

function connect(sub: string, role: UserRole, send = vi.fn()): ReturnType<typeof vi.fn> {
    registry.register(sub, { send } as unknown as WebSocket, { id: `id-${sub}`, username: `user-${sub}`, role });
    return send;
}

describe("US-010/CA-69 - ConnectionRegistryGameStartAnnouncer.announce(announcement) tells the buzzers connected that the game starts", () => {
    it("should send game_started with the quiz, the question count and the participant count to each buzzer connected, and nothing to the admin", () => {
        const first = connect("A", UserRole.PLAYER);
        const admin = connect("admin", UserRole.ADMIN);
        const second = connect("B", UserRole.PLAYER);

        announcer.announce(ANNOUNCEMENT);

        const expected = JSON.stringify({ type: "game_started", ...ANNOUNCEMENT });
        expect(first).toHaveBeenCalledExactlyOnceWith(expected);
        expect(second).toHaveBeenCalledExactlyOnceWith(expected);
        expect(admin).not.toHaveBeenCalled();
    });
});

describe("US-010/CA-69 - A buzzer that cannot be told does not fail the start of the game, which is written already", () => {
    it("should not throw, and tell the other buzzers, when the send to one buzzer fails", () => {
        connect("A", UserRole.PLAYER, vi.fn(() => { throw new Error("socket broken"); }));
        const healthy = connect("B", UserRole.PLAYER);

        expect(() => announcer.announce(ANNOUNCEMENT)).not.toThrow();
        expect(healthy).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ type: "game_started", ...ANNOUNCEMENT }));
    });
});
