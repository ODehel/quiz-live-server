import { Clock } from "../common/clock.interface";
import { GamePilot, TitleAnnouncement } from "./game-pilot.interface";
import { GamePilotRepository } from "./game-pilot-repository.interface";
import { QuizQuestions } from "./quiz-questions.interface";

export class DefaultGamePilot implements GamePilot {
    constructor(_clock: Clock, _games: GamePilotRepository, _quizQuestions: QuizQuestions) {
    }

    announceTitle(): TitleAnnouncement {
        return { kind: "invalid_state" };
    }
}
