import { GameResults } from "./game-results.interface";

export interface GameResultsService {
    // The final results of the game; throws InvalidUuidError for a malformed id, NotFoundError when no game has it, GameNotCompletedError when it is not COMPLETED.
    getResults(id: string): GameResults;
}
