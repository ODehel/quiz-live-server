import { Clock } from "../common/clock.interface";
import { GameId } from "./game-id";
import { GameRecoveryRepository } from "./game-recovery-repository.interface";
import { GameRecoveryReporter } from "./game-recovery-reporter.interface";

// At startup, reopens the game that a stop left in the middle of a question, so that the master can play it again (US-019 CA-1 to CA-9).
export class GameRecovery {
    constructor(private clock: Clock, private games: GameRecoveryRepository, private reporter: GameRecoveryReporter) {
    }

    // Never throws, whether the search of the game or its reopening fails: a hub that cannot reopen the game starts anyway and leaves it as it was (CA-9).
    run(): void {
        let gameId: GameId | undefined;
        try {
            const interrupted = this.games.getInterrupted();
            if (interrupted === undefined) {
                this.reporter.nothingToRecover();
                return;
            }
            gameId = interrupted.id;
            const newQuestionIndex = this.games.reopen(gameId, this.clock.now().toISOString());
            this.reporter.recovered({ gameId, oldStatus: interrupted.status, newQuestionIndex });
        } catch (error: unknown) {
            this.reporter.failed({ gameId, error: error instanceof Error ? error.message : String(error) });
        }
    }
}
