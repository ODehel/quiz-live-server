import { GameStatus } from "./game-status.interface";
import { AnswerValue } from "./question-answers";

export interface ActiveGame {
    id: string;
    quiz_id: string;
    status: GameStatus;
    current_question_index: number;
}

export interface BuzzerParticipant {
    order: number;
    name: string;
}

// What a participant is credited with for a question; answer is null for a participant who gave none.
export interface QuestionResult {
    id: string;
    question_id: string;
    participant_order: number;
    answer: AnswerValue | null;
    time_ms: number;
    points_earned: number;
    cumulative_score: number;
}

export interface ParticipantScore {
    order: number;
    score: number;
}

export interface GamePilotRepository {
    // The one game whose status is neither COMPLETED nor IN_ERROR; undefined when there is none.
    getActive(): ActiveGame | undefined;
    transition(id: string, status: GameStatus, updatedAt: string): void;
    // The participant of the game the buzzer with that subject was assigned to at the start; undefined when there is none.
    participantOfBuzzer(gameId: string, sub: string): BuzzerParticipant | undefined;
    // Every participant of the game with the points earned on the questions saved so far, by order.
    participantScores(gameId: string): ParticipantScore[];
    // Saves the results of a question and moves the game to QUESTION_CLOSED, both or neither.
    closeQuestion(gameId: string, results: QuestionResult[], closedAt: string): void;
}
