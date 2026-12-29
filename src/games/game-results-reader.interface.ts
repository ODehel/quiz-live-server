import { GameId } from "./game-id";
import { GamePilotRepository, QuestionResult } from "./game-pilot-repository.interface";

// What is saved of a question closed in a game.
export type SavedAnswer = Omit<QuestionResult, "id">;

// What the results of a game read: the scores the pilot already reads, and the answers saved.
export interface GameResultsReader extends Pick<GamePilotRepository, "participantScores"> {
    // Every answer saved in the game, by participant order.
    answersOf(gameId: GameId): SavedAnswer[];
    // The index in the quiz of the question the game is at, or stopped at; the game exists.
    currentQuestionIndexOf(gameId: GameId): number;
}
