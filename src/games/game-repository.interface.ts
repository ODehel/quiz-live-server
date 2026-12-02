import { BuzzerAssignment } from "./buzzer-assignment.interface";
import { Game } from "./game.interface";

export interface GameRepository {
    insertIfNoActiveGame(game: Game): boolean;
    getById(id: string): Game | undefined;
    start(id: string, startedAt: string, assignments: BuzzerAssignment[]): void;
    // Removes the game, whatever its status, with its participants and its answers; false when no game has that id.
    delete(id: string): boolean;
    // Every game stored, whatever its status.
    count(): number;
}
