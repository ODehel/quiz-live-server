import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { connectTo, newRegistry } from "../test-support/system-sound-buzzers";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "../websocket/connection-registry";
import { QuestionTimer } from "../websocket/question-timer";
import { ConnectionRegistryGameAbandonmentAnnouncer } from "./connection-registry-game-abandonment-announcer";
import { gameIdOf } from "./game-id";

const GAME_ID = gameIdOf("019d9a00-0000-7000-8000-000000000001");
const GAME_ABANDONED = JSON.stringify({ type: "game_abandoned", game_id: GAME_ID });

let registry: ConnectionRegistry;
let questionTimer: QuestionTimer;
let timer: { cancel: Mock<() => void> };
let announcer: ConnectionRegistryGameAbandonmentAnnouncer;

beforeEach(() => {
    registry = newRegistry();
    questionTimer = new QuestionTimer();
    timer = { cancel: vi.fn<() => void>() };
    questionTimer.start(timer);
    announcer = new ConnectionRegistryGameAbandonmentAnnouncer(registry, questionTimer);
});

const connect = (sub: string, role: UserRole, send = vi.fn()) => connectTo(registry, sub, role, send);

describe("US-010/CA-70 - ConnectionRegistryGameAbandonmentAnnouncer.announce(gameId) tells the clients connected that the game is abandoned", () => {
    it("should send game_abandoned with the id of the game to each buzzer connected, with or without a participant, and to the admin", () => {
        const alice = connect("A", UserRole.PLAYER);
        const bob = connect("B", UserRole.PLAYER);
        const admin = connect("admin", UserRole.ADMIN);

        announcer.announce(GAME_ID);

        expect(alice).toHaveBeenCalledExactlyOnceWith(GAME_ABANDONED);
        expect(bob).toHaveBeenCalledExactlyOnceWith(GAME_ABANDONED);
        expect(admin).toHaveBeenCalledExactlyOnceWith(GAME_ABANDONED);
    });
    it("should send it to the buzzers alone when no admin is connected, and to the admin alone when no buzzer is connected", () => {
        const alice = connect("A", UserRole.PLAYER);
        announcer.announce(GAME_ID);
        expect(alice).toHaveBeenCalledExactlyOnceWith(GAME_ABANDONED);

        const lonelyRegistry = newRegistry();
        const admin = connectTo(lonelyRegistry, "admin", UserRole.ADMIN);
        new ConnectionRegistryGameAbandonmentAnnouncer(lonelyRegistry, questionTimer).announce(GAME_ID);
        expect(admin).toHaveBeenCalledExactlyOnceWith(GAME_ABANDONED);
    });
    it("should not throw, and tell the others all the same, when the socket of a buzzer or of the admin throws", () => {
        const failing = () => { throw new Error("socket closed"); };
        connect("A", UserRole.PLAYER, vi.fn(failing));
        const bob = connect("B", UserRole.PLAYER);
        connect("admin", UserRole.ADMIN, vi.fn(failing));

        expect(() => announcer.announce(GAME_ID)).not.toThrow();
        expect(bob).toHaveBeenCalledExactlyOnceWith(GAME_ABANDONED);
    });
    it("should do nothing when nobody is connected", () => {
        expect(() => announcer.announce(GAME_ID)).not.toThrow();
    });
});

describe("US-010/CA-70 - ConnectionRegistryGameAbandonmentAnnouncer.announce(gameId) stops the timer of the question before anyone is told", () => {
    it("should cancel the timer of the question open now, then send game_abandoned", () => {
        const steps: string[] = [];
        timer.cancel.mockImplementation(() => { steps.push("cancel"); });
        connect("A", UserRole.PLAYER, vi.fn(() => { steps.push("send"); }));

        announcer.announce(GAME_ID);

        expect(steps).toEqual(["cancel", "send"]);
    });
});
