import pino from "pino";
import { GameRecoveryReporter, RecoveredGame, UnrecoveredGame } from "./game-recovery-reporter.interface";

export class PinoGameRecoveryReporter implements GameRecoveryReporter {
    constructor(private logger: Pick<pino.Logger, 'info' | 'error'>) {
    }

    recovered(game: RecoveredGame): void {
        this.logger.info({ event: "GAME_RECOVERED", game_id: game.gameId, old_status: game.oldStatus, new_question_index: game.newQuestionIndex });
    }

    nothingToRecover(): void {
        this.logger.info({ event: "GAME_RECOVERY_NONE" });
    }

    failed(game: UnrecoveredGame): void {
        this.logger.error({ event: "GAME_RECOVERY_FAILED", game_id: game.gameId, error: game.error });
    }
}
