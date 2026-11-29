import { Clock } from "../common/clock.interface";
import { ChoicesRevelation, GamePilot, TitleAnnouncement } from "./game-pilot.interface";
import { GamePilotRepository } from "./game-pilot-repository.interface";
import { QuizQuestions } from "./quiz-questions.interface";

export class DefaultGamePilot implements GamePilot {
    constructor(private readonly clock: Clock, private readonly games: GamePilotRepository, private readonly quizQuestions: QuizQuestions) {
    }

    announceTitle(): TitleAnnouncement {
        const game = this.games.getActive();
        if (game === undefined || game.status !== "OPEN") {
            return { kind: "invalid_state" };
        }
        const { title, time_limit } = this.quizQuestions.questionAt(game.quiz_id, game.current_question_index);
        this.games.transition(game.id, "QUESTION_TITLE", this.clock.now().toISOString());
        return { kind: "announced", question: { question_index: game.current_question_index, question_type: "MCQ", title, time_limit } };
    }

    revealChoices(): ChoicesRevelation {
        const game = this.games.getActive();
        if (game === undefined || game.status !== "QUESTION_TITLE") {
            return { kind: "invalid_state" };
        }
        const { choices, time_limit } = this.quizQuestions.questionAt(game.quiz_id, game.current_question_index);
        const startedAt = this.clock.now().toISOString();
        this.games.transition(game.id, "QUESTION_OPEN", startedAt);
        return { kind: "revealed", question: { question_index: game.current_question_index, choices, started_at: startedAt, time_limit } };
    }
}
