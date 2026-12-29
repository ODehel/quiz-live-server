import { GameStatus } from "./game-status.interface";

// A participant of the final ranking, by place (US-013 CA-4); the same rank is shared by participants tied on score and total time (decision #136).
export interface FinalRanking {
    rank: number;
    order: number;
    name: string;
    score: number;
    total_time_ms: number;
}

// What a participant was credited with for a question: the letter given to an MCQ, "SPEED_WIN" for the winner of a SPEED question, null when no answer was given (US-013 CA-6).
export interface QuestionAnswerOutcome {
    participant_order: number;
    answer: string | null;
    time_ms: number;
    points_earned: number;
    cumulative_score: number;
}

// A question of the quiz, played for a game IN_ERROR (US-013 CA-18), with what was saved for it: every participant for an MCQ, the winner alone for a SPEED question, nobody when it had no winner (US-013 CA-5).
export interface QuestionOutcome {
    question_id: string;
    answers: QuestionAnswerOutcome[];
}

export interface GameResults {
    game_id: string;
    quiz_id: string;
    status: GameStatus;
    ranking: FinalRanking[];
    questions: QuestionOutcome[];
}
