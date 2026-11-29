import { GameStatus } from "./game-status.interface";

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

export interface GamePilotRepository {
    // The one game whose status is neither COMPLETED nor IN_ERROR; undefined when there is none.
    getActive(): ActiveGame | undefined;
    transition(id: string, status: GameStatus, updatedAt: string): void;
    // The participant of the game the buzzer with that subject was assigned to at the start; undefined when there is none.
    participantOfBuzzer(gameId: string, sub: string): BuzzerParticipant | undefined;
}
