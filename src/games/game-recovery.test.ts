import { beforeEach, describe, expect, it, vi } from "vitest";
import { GameRecovery } from "./game-recovery";
import { GameRecoveryRepository } from "./game-recovery-repository.interface";
import { GameRecoveryReporter } from "./game-recovery-reporter.interface";
import { gameIdOf } from "./game-id";
import { QuizQuestions } from "./quiz-questions.interface";
import { quizIdOf } from "../quizzes/quiz-id";

const GAME_ID = gameIdOf("019d9a00-0000-7000-8000-000000000001");
const QUIZ_ID = quizIdOf("019d6cdd-30db-7437-ac57-5826c0695222");
const NOW = "2026-12-23T21:00:00.000Z";

let games: GameRecoveryRepository;
let quizQuestions: Pick<QuizQuestions, "hasQuestionAt">;
let reporter: GameRecoveryReporter;
let recovery: GameRecovery;

beforeEach(() => {
    games = { getInterrupted: vi.fn().mockReturnValue(undefined), reopen: vi.fn().mockReturnValue(2) };
    quizQuestions = { hasQuestionAt: vi.fn().mockReturnValue(true) };
    reporter = { recovered: vi.fn(), nothingToRecover: vi.fn(), failed: vi.fn() };
    recovery = new GameRecovery({ now: () => new Date(NOW) }, games, quizQuestions, reporter);
});

describe("US-019/CA-1 and CA-22 - GameRecovery.run() touches nothing when no game is left in a question", () => {
    it("should reopen no game and report that there is nothing to recover", () => {
        recovery.run()();

        expect(games.reopen).not.toHaveBeenCalled();
        expect(reporter.nothingToRecover).toHaveBeenCalledOnce();
        expect(reporter.recovered).not.toHaveBeenCalled();
    });
});

describe("US-019/CA-2 and CA-21 - GameRecovery.run() reopens the game left in a question", () => {
    beforeEach(() => {
        vi.mocked(games.getInterrupted).mockReturnValue({ id: GAME_ID, status: "QUESTION_BUZZED", quiz_id: QUIZ_ID, current_question_index: 2 });
    });

    it("should reopen the game at the current instant", () => {
        recovery.run()();

        expect(games.reopen).toHaveBeenCalledExactlyOnceWith(GAME_ID, NOW);
    });
    it("should report the game with its old status and the index it was reopened at", () => {
        recovery.run()();

        expect(reporter.recovered).toHaveBeenCalledExactlyOnceWith({ gameId: GAME_ID, oldStatus: "QUESTION_BUZZED", newQuestionIndex: 2 });
        expect(reporter.nothingToRecover).not.toHaveBeenCalled();
        expect(reporter.failed).not.toHaveBeenCalled();
    });
});

describe("US-019/CA-3 - GameRecovery.run() leaves closed the game whose last question was corrected (#276)", () => {
    beforeEach(() => {
        vi.mocked(games.getInterrupted).mockReturnValue({ id: GAME_ID, status: "QUESTION_CLOSED", quiz_id: QUIZ_ID, current_question_index: 4 });
        vi.mocked(quizQuestions.hasQuestionAt).mockReturnValue(false);
    });

    it("should ask whether the quiz has a question after the closed one", () => {
        recovery.run()();

        expect(quizQuestions.hasQuestionAt).toHaveBeenCalledExactlyOnceWith(QUIZ_ID, 5);
    });
    it("should not reopen the game, so that the master moves on and the game completes", () => {
        recovery.run()();

        expect(games.reopen).not.toHaveBeenCalled();
    });
    it("should report the game recovered at the index of its last question, with its old status", () => {
        recovery.run()();

        expect(reporter.recovered).toHaveBeenCalledExactlyOnceWith({ gameId: GAME_ID, oldStatus: "QUESTION_CLOSED", newQuestionIndex: 4 });
    });
    it("should still reopen a closed game that has a question after the current one", () => {
        vi.mocked(quizQuestions.hasQuestionAt).mockReturnValue(true);

        recovery.run()();

        expect(games.reopen).toHaveBeenCalledExactlyOnceWith(GAME_ID, NOW);
    });
    it("should reopen a game in another status without asking whether the quiz has a question after", () => {
        vi.mocked(games.getInterrupted).mockReturnValue({ id: GAME_ID, status: "QUESTION_OPEN", quiz_id: QUIZ_ID, current_question_index: 4 });

        recovery.run()();

        expect(games.reopen).toHaveBeenCalledExactlyOnceWith(GAME_ID, NOW);
        expect(quizQuestions.hasQuestionAt).not.toHaveBeenCalled();
    });
});

describe("US-019/CA-9 and CA-23 - GameRecovery.run() lets the hub start when the write fails", () => {
    beforeEach(() => {
        vi.mocked(games.getInterrupted).mockReturnValue({ id: GAME_ID, status: "QUESTION_OPEN", quiz_id: QUIZ_ID, current_question_index: 2 });
        vi.mocked(games.reopen).mockImplementation(() => { throw new Error("database is locked"); });
    });

    it("should not throw", () => {
        expect(() => recovery.run()()).not.toThrow();
    });
    it("should report the game with the message of the error, and not report a recovery", () => {
        recovery.run()();

        expect(reporter.failed).toHaveBeenCalledExactlyOnceWith({ gameId: GAME_ID, error: "database is locked" });
        expect(reporter.recovered).not.toHaveBeenCalled();
        expect(reporter.nothingToRecover).not.toHaveBeenCalled();
    });
    it("should report the text of a thrown value that is not an Error", () => {
        const refusal: unknown = "disk full";
        vi.mocked(games.reopen).mockImplementation(() => { throw refusal; });

        recovery.run()();

        expect(reporter.failed).toHaveBeenCalledExactlyOnceWith({ gameId: GAME_ID, error: "disk full" });
    });

    it("should report the failure without a game when it is the search of the game that fails", () => {
        vi.mocked(games.getInterrupted).mockImplementation(() => { throw new Error("database is locked"); });

        expect(() => recovery.run()()).not.toThrow();
        expect(reporter.failed).toHaveBeenCalledExactlyOnceWith({ gameId: undefined, error: "database is locked" });
        expect(games.reopen).not.toHaveBeenCalled();
    });
});

describe("US-001/CA-8 and US-019/CA-8 - GameRecovery.run() reopens the game now and reports it when the hub listens", () => {
    it("should reopen the game without having reported anything yet, then report it when the function it answers is called", () => {
        vi.mocked(games.getInterrupted).mockReturnValue({ id: GAME_ID, status: "QUESTION_OPEN", quiz_id: QUIZ_ID, current_question_index: 2 });

        const report = recovery.run();

        expect(games.reopen).toHaveBeenCalledOnce();
        expect(reporter.recovered).not.toHaveBeenCalled();
        report();
        expect(reporter.recovered).toHaveBeenCalledOnce();
    });
    it.each([
        ["nothing to recover", undefined, () => reporter.nothingToRecover],
        ["a failure", new Error("database is locked"), () => reporter.failed]
    ])("should report %s only when the function it answers is called", (_, failure, reported) => {
        if (failure !== undefined) {
            vi.mocked(games.getInterrupted).mockImplementation(() => { throw failure; });
        }

        const report = recovery.run();

        expect(reported()).not.toHaveBeenCalled();
        report();
        expect(reported()).toHaveBeenCalledOnce();
    });
});
