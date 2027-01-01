import { Transaction } from "../common/transaction.interface";
import { GameId } from "./game-id";
import { GameRemoval } from "./game-removal.interface";
import { GameRepository } from "./game-repository.interface";
import { HiddenQuizzes } from "./hidden-quizzes.interface";

// Removes a game, and its quiz too when it was deleted and kept for that game alone: its questions can then be deleted.
export class QuizPurgingGameRemoval implements GameRemoval {
    constructor(private readonly transaction: Transaction, private readonly games: GameRepository, private readonly hiddenQuizzes: HiddenQuizzes) {
    }

    delete(id: GameId): boolean {
        return this.transaction.run(() => {
            const quizId = this.games.getById(id)?.quiz_id;
            const deleted = this.games.delete(id);
            if (quizId !== undefined && !this.games.hasGameOf(quizId)) {
                this.hiddenQuizzes.purgeHidden(quizId);
            }
            return deleted;
        });
    }
}
