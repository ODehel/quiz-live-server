import { BuzzerAssignment } from "./buzzer-assignment.interface";
import { Game } from "./game.interface";

export interface GameRepository {
    insertIfNoActiveGame(game: Game): boolean;
    getById(id: string): Game | undefined;
    start(id: string, startedAt: string, assignments: BuzzerAssignment[]): void;
}
