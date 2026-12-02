import { BuzzerAssignment } from "./buzzer-assignment.interface";
import { Game } from "./game.interface";

export interface GameRepository {
    insertIfNoActiveGame(game: Game): boolean;
    getById(id: string): Game | undefined;
    start(id: string, startedAt: string, assignments: BuzzerAssignment[]): void;
    // Removes the game, whatever its status, with its participants and its answers; false when no game has that id.
    delete(id: string): boolean;
    // The games of the page, the latest created first (the greatest id first among those created at the same instant), whatever their status.
    getAll(page: number, limit: number): Game[];
    // Every game stored, whatever its status.
    count(): number;
}
