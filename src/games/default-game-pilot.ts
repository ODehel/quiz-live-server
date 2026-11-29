import { Clock } from "../common/clock.interface";
import { AnswerRecording, ChoicesRevelation, GamePilot, TitleAnnouncement } from "./game-pilot.interface";
import { ActiveGame, GamePilotRepository } from "./game-pilot-repository.interface";
import { GameStatus } from "./game-status.interface";
import { QuizQuestions } from "./quiz-questions.interface";

export class DefaultGamePilot implements GamePilot {
    constructor(private readonly clock: Clock, private readonly games: GamePilotRepository, private readonly quizQuestions: QuizQuestions) {
    }

    announceTitle(): TitleAnnouncement {
        const game = this.activeGameIn("OPEN");
        if (game === undefined) {
            return { kind: "invalid_state" };
        }
        const { title, time_limit } = this.quizQuestions.questionAt(game.quiz_id, game.current_question_index);
        this.games.transition(game.id, "QUESTION_TITLE", this.clock.now().toISOString());
        return { kind: "announced", question: { question_index: game.current_question_index, question_type: "MCQ", title, time_limit } };
    }

    revealChoices(): ChoicesRevelation {
        const game = this.activeGameIn("QUESTION_TITLE");
        if (game === undefined) {
            return { kind: "invalid_state" };
        }
        const { choices, time_limit } = this.quizQuestions.questionAt(game.quiz_id, game.current_question_index);
        const startedAt = this.clock.now().toISOString();
        this.games.transition(game.id, "QUESTION_OPEN", startedAt);
        return { kind: "revealed", question: { question_index: game.current_question_index, choices, started_at: startedAt, time_limit } };
    }

    recordAnswer(_sub: string, _value: unknown): AnswerRecording {
        return { kind: "ignored", reason: "INVALID_STATE", game_id: null, participant_order: null };
    }

    // The active game when it is in the given status; undefined when there is none or it is in another one.
    private activeGameIn(status: GameStatus): ActiveGame | undefined {
        const game = this.games.getActive();
        return game?.status === status ? game : undefined;
    }
}
