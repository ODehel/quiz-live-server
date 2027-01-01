import { beforeEach, describe, expect, it, vi } from "vitest";
import { connectTo, newRegistry } from "../test-support/system-sound-buzzers";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "../websocket/connection-registry";
import { ConnectionRegistryGameCompletionAnnouncer } from "./connection-registry-game-completion-announcer";
import { gameIdOf } from "./game-id";
import { GamePilotRepository, ParticipantScore } from "./game-pilot-repository.interface";
import { buzzerSubOf } from "./buzzer-sub";
import { BuzzerUsernames } from "./buzzer-usernames.interface";
import { participantOrderOf } from "./participant-order";

const GAME_ID = gameIdOf("019d9a00-0000-7000-8000-000000000001");
const SCORES: ParticipantScore[] = [
    { order: participantOrderOf(1), name: "Alice", buzzer_sub: buzzerSubOf("A"), score: 0, total_time_ms: 7000 },
    { order: participantOrderOf(2), name: "Bob", buzzer_sub: null, score: 30, total_time_ms: 7500 }
];
const GAME_COMPLETED = JSON.stringify({
    type: "game_completed",
    ranking: [
        { rank: 1, participant_name: "Bob", cumulative_score: 30, total_time_ms: 7500, buzzer_username: null },
        { rank: 2, participant_name: "Alice", cumulative_score: 0, total_time_ms: 7000, buzzer_username: "quiz_buzzer_01" }
    ]
});

let registry: ConnectionRegistry;
let scores: Pick<GamePilotRepository, "participantScores">;
let usernames: BuzzerUsernames;
let announcer: ConnectionRegistryGameCompletionAnnouncer;

beforeEach(() => {
    registry = newRegistry();
    scores = { participantScores: vi.fn().mockReturnValue(SCORES) };
    usernames = { usernameOf: vi.fn().mockResolvedValue("quiz_buzzer_01") };
    announcer = new ConnectionRegistryGameCompletionAnnouncer(registry, scores, usernames);
});

const connect = (sub: string, role: UserRole, send = vi.fn()) => connectTo(registry, sub, role, send);

describe("US-010/CA-71 - ConnectionRegistryGameCompletionAnnouncer.announce(gameId) tells the buzzers connected that the game is completed", () => {
    it("should send game_completed with the ranking of the scores saved to each buzzer connected, with or without a participant", async () => {
        const alice = connect("A", UserRole.PLAYER);
        const stranger = connect("Z", UserRole.PLAYER);

        await announcer.announce(GAME_ID);

        expect(scores.participantScores).toHaveBeenCalledExactlyOnceWith(GAME_ID);
        expect(alice).toHaveBeenCalledExactlyOnceWith(GAME_COMPLETED);
        expect(stranger).toHaveBeenCalledExactlyOnceWith(GAME_COMPLETED);
    });
    it("should not tell the admin", async () => {
        const admin = connect("admin", UserRole.ADMIN);
        connect("A", UserRole.PLAYER);

        await announcer.announce(GAME_ID);

        expect(admin).not.toHaveBeenCalled();
    });
    it("should not throw, and tell the others all the same, when the socket of a buzzer throws", async () => {
        connect("A", UserRole.PLAYER, vi.fn(() => { throw new Error("socket closed"); }));
        const bob = connect("B", UserRole.PLAYER);

        await expect(announcer.announce(GAME_ID)).resolves.toBeUndefined();
        expect(bob).toHaveBeenCalledExactlyOnceWith(GAME_COMPLETED);
    });
    it("should do nothing when nobody is connected", async () => {
        await expect(announcer.announce(GAME_ID)).resolves.toBeUndefined();
    });
    it("should tell nobody, and not throw, when the username of a buzzer cannot be read", async () => {
        const alice = connect("A", UserRole.PLAYER);
        vi.mocked(usernames.usernameOf).mockRejectedValue(new Error("users unreadable"));

        await expect(announcer.announce(GAME_ID)).resolves.toBeUndefined();

        expect(alice).not.toHaveBeenCalled();
    });
});
