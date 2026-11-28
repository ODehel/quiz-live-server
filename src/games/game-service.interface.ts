import { CreateGameInput } from "./create-game-input.interface";
import { Game } from "./game.interface";

export interface GameService {
    createGame(input: CreateGameInput): Game;
    getGameById(id: string): Game;
}
