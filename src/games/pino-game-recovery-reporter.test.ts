import pino from "pino";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PinoGameRecoveryReporter } from "./pino-game-recovery-reporter";
import { gameIdOf } from "./game-id";

const GAME_ID = gameIdOf("019d9a00-0000-7000-8000-000000000001");

describe("US-019 (logging) - PinoGameRecoveryReporter writes the structured events of the recovery", () => {
    let logger: Pick<pino.Logger, "info" | "error">;
    let reporter: PinoGameRecoveryReporter;

    beforeEach(() => {
        logger = { info: vi.fn(), error: vi.fn() };
        reporter = new PinoGameRecoveryReporter(logger);
    });

    it("CA-21 reports GAME_RECOVERED at INFO with the game, its old status and its new question index", () => {
        reporter.recovered({ gameId: GAME_ID, oldStatus: "QUESTION_OPEN", newQuestionIndex: 3 });

        expect(logger.info).toHaveBeenCalledExactlyOnceWith({ event: "GAME_RECOVERED", game_id: GAME_ID, old_status: "QUESTION_OPEN", new_question_index: 3 });
        expect(logger.error).not.toHaveBeenCalled();
    });

    it("CA-22 reports GAME_RECOVERY_NONE at INFO", () => {
        reporter.nothingToRecover();

        expect(logger.info).toHaveBeenCalledExactlyOnceWith({ event: "GAME_RECOVERY_NONE" });
        expect(logger.error).not.toHaveBeenCalled();
    });

    it("CA-23 reports GAME_RECOVERY_FAILED at ERROR with the game and the error", () => {
        reporter.failed({ gameId: GAME_ID, error: "database is locked" });

        expect(logger.error).toHaveBeenCalledExactlyOnceWith({ event: "GAME_RECOVERY_FAILED", game_id: GAME_ID, error: "database is locked" });
        expect(logger.info).not.toHaveBeenCalled();
    });
});
