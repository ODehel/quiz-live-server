import { GameId } from "./game-id";
import { QuizId } from "../quizzes/quiz-id";
import { GameStatus } from "./game-status.interface";

interface StartedParticipant {
    order: number;
    name: string;
    buzzer_username: string | null;
}

export interface StartedGame {
    id: GameId;
    quiz_id: QuizId;
    status: GameStatus;
    created_at: string;
    last_updated_at: string | null;
    participants: StartedParticipant[];
}
