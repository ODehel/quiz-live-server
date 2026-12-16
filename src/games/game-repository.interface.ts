import { GameId } from "./game-id";
import { QuestionId } from "../questions/question-id";
import { QuizId } from "../quizzes/quiz-id";
import { BuzzerAssignment } from "./buzzer-assignment.interface";
import { GameStatus } from "./game-status.interface";
import { Game } from "./game.interface";

export interface GameRepository {
    insertIfNoActiveGame(game: Game): boolean;
    getById(id: GameId): Game | undefined;
    start(id: GameId, startedAt: string, assignments: BuzzerAssignment[]): void;
    // Sets the status and the last update date of the game, and nothing else.
    transition(id: GameId, status: GameStatus, updatedAt: string): void;
    // Puts the participants given in place of those of the game, and sets its last update date; nothing else of the game changes.
    replaceParticipants(id: GameId, participants: Game["participants"], updatedAt: string): void;
    // Gives each participant of the game whose order is given the name given, and sets the last update date of the game; nothing else of the game changes.
    // A participant renamed is written again without buzzer: only a PENDING game, which has none, is renamed.
    renameParticipants(id: GameId, participants: Game["participants"], updatedAt: string): void;
    // Removes the game, whatever its status, with its participants and its answers; false when no game has that id.
    delete(id: GameId): boolean;
    // The games of the page, the latest created first (the greatest id first among those created at the same instant), whatever their status.
    getAll(page: number, limit: number): Game[];
    // Removes the games of the quiz that are COMPLETED or IN_ERROR, with their participants and their answers; the other games are kept.
    deleteFinishedOf(quizId: QuizId): void;
    // Whether the game that is neither COMPLETED nor IN_ERROR is a game of the quiz.
    hasActiveGameOf(quizId: QuizId): boolean;
    // Whether at least one answer is recorded for the question, in any game.
    hasAnswerFor(questionId: QuestionId): boolean;
    // Every game stored, whatever its status.
    count(): number;
}
