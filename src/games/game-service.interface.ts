import { Pagination } from "../common/pagination.interface";
import { CreateGameInput } from "./create-game-input.interface";
import { Game } from "./game.interface";
import { ListedGame } from "./listed-game.interface";
import { PatchGameInput } from "./patch-game-input.interface";
import { StartedGame } from "./started-game.interface";
import { UpdateGameInput } from "./update-game-input.interface";

export interface GameService {
    createGame(input: CreateGameInput): Game;
    getGameById(id: string): Game;
    startGame(id: string): StartedGame;
    updateGame(id: string, input: UpdateGameInput): Game;
    patchGame(id: string, input: PatchGameInput): Game;
    deleteGame(id: string): void;
    getAll(page: number, limit: number): Pagination<ListedGame>;
}
