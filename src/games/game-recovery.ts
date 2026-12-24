import { Clock } from "../common/clock.interface";
import { GameId } from "./game-id";
import { GameRecoveryRepository, InterruptedGame } from "./game-recovery-repository.interface";
import { QuizQuestions } from "./quiz-questions.interface";
import { GameRecoveryReporter } from "./game-recovery-reporter.interface";

// At startup, reopens the game that a stop left in the middle of a question, so that the master can play it again (US-019 CA-1 to CA-9).
export class GameRecovery {
    constructor(private clock: Clock, private games: GameRecoveryRepository, private quizQuestions: Pick<QuizQuestions, "hasQuestionAt">, private reporter: GameRecoveryReporter) {
    }

    // Reopens the game now and answers the function that reports what happened: the journal is written when the hub listens, so that a hub refused its port leaves nothing on its
    // standard output (US-001 CA-8). Never throws, whether the search of the game or its reopening fails: a hub that cannot reopen the game starts anyway and leaves it as it was (US-019 CA-9).
    run(): () => void {
        let gameId: GameId | undefined;
        try {
            const interrupted = this.games.getInterrupted();
            if (interrupted === undefined) {
                return () => this.reporter.nothingToRecover();
            }
            gameId = interrupted.id;
            if (this.isLastQuestionClosed(interrupted)) {
                // The correction saved the scores of the last question: the game stays closed on it and the master moves on, which completes it (US-019 CA-3).
                return () => this.reporter.recovered({ gameId: interrupted.id, oldStatus: interrupted.status, newQuestionIndex: interrupted.current_question_index });
            }
            const newQuestionIndex = this.games.reopen(gameId, this.clock.now().toISOString());
            return () => this.reporter.recovered({ gameId: interrupted.id, oldStatus: interrupted.status, newQuestionIndex });
        } catch (error: unknown) {
            const failure = { gameId, error: error instanceof Error ? error.message : String(error) };
            return () => this.reporter.failed(failure);
        }
    }

    private isLastQuestionClosed(game: InterruptedGame): boolean {
        return game.status === "QUESTION_CLOSED" && !this.quizQuestions.hasQuestionAt(game.quiz_id, game.current_question_index + 1);
    }
}
