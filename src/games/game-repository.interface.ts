import { Game } from "./game.interface";

export interface GameRepository {
    insertIfNoActiveGame(game: Game): boolean;
}
