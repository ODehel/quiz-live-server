import { BuzzerSub } from "./buzzer-sub";
import { GameId } from "./game-id";
import { GameStatus, TransitionTarget } from "./game-status.interface";
import { ParticipantOrder } from "./participant-order";
import { QuestionId } from "../questions/question-id";
import { QuestionResultId } from "./question-result-id";
import { QuizId } from "../quizzes/quiz-id";
import { RecordedAnswer } from "./recorded-answer";

// A game as the pilot reads it, whatever its status: the one in progress, or the last one when it is over.
export interface PilotedGame {
    id: GameId;
    quiz_id: QuizId;
    status: GameStatus;
    current_question_index: number;
}

export interface BuzzerParticipant {
    order: ParticipantOrder;
    name: string;
}

// What a participant is credited with for a question: the letter it gave to an MCQ, the win of a SPEED question, or no answer.
export interface QuestionResult {
    id: QuestionResultId;
    question_id: QuestionId;
    participant_order: ParticipantOrder;
    answer: RecordedAnswer;
    time_ms: number;
    points_earned: number;
    cumulative_score: number;
}

export type SavedResult = Pick<QuestionResult, "answer" | "points_earned">;

// A participant of the game: the buzzer assigned at the start (null when there is none), the points earned and the time spent answering on the questions saved so far.
export interface ParticipantScore {
    order: ParticipantOrder;
    name: string;
    buzzer_sub: BuzzerSub | null;
    score: number;
    total_time_ms: number;
}

// A write of the status throws InvalidTransitionError when the game is not in a status it can leave for the new one, NotFoundError when no game has that id; nothing is written.
export interface GamePilotRepository {
    // The one game whose status is neither COMPLETED nor IN_ERROR; undefined when there is none.
    getActive(): PilotedGame | undefined;
    // The game created last, whatever its status; undefined when there is none.
    getLast(): PilotedGame | undefined;
    transition(id: GameId, status: TransitionTarget, updatedAt: string): void;
    // Sets the question index and moves the game to OPEN, in one write.
    moveToQuestion(id: GameId, index: number, updatedAt: string): void;
    // The participant of the game the buzzer with that subject was assigned to at the start; undefined when there is none.
    participantOfBuzzer(gameId: GameId, sub: BuzzerSub): BuzzerParticipant | undefined;
    // Every participant of the game with the points and the time of the questions saved so far, by order.
    participantScores(gameId: GameId): ParticipantScore[];
    // What the participant of the game is credited with for the question saved: no answer and no point when nothing is saved for it (a SPEED question it did not win).
    savedResultOf(gameId: GameId, questionId: QuestionId, participantOrder: ParticipantOrder): SavedResult;
    // Saves the results of a question and moves the game to QUESTION_CLOSED, both or neither.
    closeQuestion(gameId: GameId, results: QuestionResult[], closedAt: string): void;
}
