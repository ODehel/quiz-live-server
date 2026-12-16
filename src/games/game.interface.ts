import { GameId } from "./game-id";
import { QuizId } from "../quizzes/quiz-id";
import { GameStatus } from "./game-status.interface";

interface Participant {
    order: number;
    name: string;
}

export interface Game {
    id: GameId;
    quiz_id: QuizId;
    status: GameStatus;
    created_at: string;
    last_updated_at: string | null;
    participants: Participant[];
}
