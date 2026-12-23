import { beforeEach, describe, expect, it, vi } from "vitest";
import { GameRecovery } from "./game-recovery";
import { GameRecoveryRepository } from "./game-recovery-repository.interface";
import { GameRecoveryReporter } from "./game-recovery-reporter.interface";
import { gameIdOf } from "./game-id";

const GAME_ID = gameIdOf("019d9a00-0000-7000-8000-000000000001");
const NOW = "2026-12-23T21:00:00.000Z";

let games: GameRecoveryRepository;
let reporter: GameRecoveryReporter;
let recovery: GameRecovery;

beforeEach(() => {
    games = { getInterrupted: vi.fn().mockReturnValue(undefined), reopen: vi.fn().mockReturnValue(2) };
    reporter = { recovered: vi.fn(), nothingToRecover: vi.fn(), failed: vi.fn() };
    recovery = new GameRecovery({ now: () => new Date(NOW) }, games, reporter);
});

describe("US-019/CA-1 and CA-22 - GameRecovery.run() touches nothing when no game is left in a question", () => {
    it("should reopen no game and report that there is nothing to recover", () => {
        recovery.run();

        expect(games.reopen).not.toHaveBeenCalled();
        expect(reporter.nothingToRecover).toHaveBeenCalledOnce();
        expect(reporter.recovered).not.toHaveBeenCalled();
    });
});

describe("US-019/CA-2 and CA-21 - GameRecovery.run() reopens the game left in a question", () => {
    beforeEach(() => {
        vi.mocked(games.getInterrupted).mockReturnValue({ id: GAME_ID, status: "QUESTION_BUZZED" });
    });

    it("should reopen the game at the current instant", () => {
        recovery.run();

        expect(games.reopen).toHaveBeenCalledExactlyOnceWith(GAME_ID, NOW);
    });
    it("should report the game with its old status and the index it was reopened at", () => {
        recovery.run();

        expect(reporter.recovered).toHaveBeenCalledExactlyOnceWith({ gameId: GAME_ID, oldStatus: "QUESTION_BUZZED", newQuestionIndex: 2 });
        expect(reporter.nothingToRecover).not.toHaveBeenCalled();
        expect(reporter.failed).not.toHaveBeenCalled();
    });
});

describe("US-019/CA-9 and CA-23 - GameRecovery.run() lets the hub start when the write fails", () => {
    beforeEach(() => {
        vi.mocked(games.getInterrupted).mockReturnValue({ id: GAME_ID, status: "QUESTION_OPEN" });
        vi.mocked(games.reopen).mockImplementation(() => { throw new Error("database is locked"); });
    });

    it("should not throw", () => {
        expect(() => recovery.run()).not.toThrow();
    });
    it("should report the game with the message of the error, and not report a recovery", () => {
        recovery.run();

        expect(reporter.failed).toHaveBeenCalledExactlyOnceWith({ gameId: GAME_ID, error: "database is locked" });
        expect(reporter.recovered).not.toHaveBeenCalled();
        expect(reporter.nothingToRecover).not.toHaveBeenCalled();
    });
    it("should report the text of a thrown value that is not an Error", () => {
        const refusal: unknown = "disk full";
        vi.mocked(games.reopen).mockImplementation(() => { throw refusal; });

        recovery.run();

        expect(reporter.failed).toHaveBeenCalledExactlyOnceWith({ gameId: GAME_ID, error: "disk full" });
    });

    it("should report the failure without a game when it is the search of the game that fails", () => {
        vi.mocked(games.getInterrupted).mockImplementation(() => { throw new Error("database is locked"); });

        expect(() => recovery.run()).not.toThrow();
        expect(reporter.failed).toHaveBeenCalledExactlyOnceWith({ gameId: undefined, error: "database is locked" });
        expect(games.reopen).not.toHaveBeenCalled();
    });
});
