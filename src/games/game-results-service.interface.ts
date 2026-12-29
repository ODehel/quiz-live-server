import { GameResults } from "./game-results.interface";

export interface GameResultsService {
    // The final results of a COMPLETED game, or the partial ones of a game IN_ERROR; throws InvalidUuidError for a malformed id, NotFoundError when no game has it, GameNotCompletedError when it is neither.
    getResults(id: string): GameResults;
}
