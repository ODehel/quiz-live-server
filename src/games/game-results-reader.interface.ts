import { GameId } from "./game-id";
import { ParticipantScore, QuestionResult } from "./game-pilot-repository.interface";

// What is saved of the questions closed in a game.
export type SavedAnswer = Omit<QuestionResult, "id">;

export interface GameResultsReader {
    // Every participant of the game with the points and the time of the questions saved, by order.
    participantScores(gameId: GameId): ParticipantScore[];
    // Every answer saved in the game, by participant order.
    answersOf(gameId: GameId): SavedAnswer[];
}
