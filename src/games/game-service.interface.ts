import { Pagination } from "../common/pagination.interface";
import { CreateGameInput } from "./create-game-input.interface";
import { Game } from "./game.interface";
import { StartedGame } from "./started-game.interface";
import { UpdateGameInput } from "./update-game-input.interface";

export interface GameService {
    createGame(input: CreateGameInput): Game;
    getGameById(id: string): Game;
    startGame(id: string): StartedGame;
    updateGame(id: string, input: UpdateGameInput): Game;
    deleteGame(id: string): void;
    getAll(page: number, limit: number): Pagination<Game>;
}
