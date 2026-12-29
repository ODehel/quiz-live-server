import { NotFoundError } from "../common/not-found-error";
import { UuidValidator } from "../common/uuid-validator.interface";
import { GameNotCompletedError } from "./game-not-completed-error";
import { GameRepository } from "./game-repository.interface";
import { GameResultsReader, SavedAnswer } from "./game-results-reader.interface";
import { FinalRanking, GameResults, QuestionAnswerOutcome, QuestionOutcome } from "./game-results.interface";
import { GameResultsService } from "./game-results-service.interface";
import { gameIdOf } from "./game-id";
import { InvalidUuidError } from "../common/invalid-uuid-error";
import { QuizQuestionOrderLookup } from "./quiz-question-order-lookup.interface";
import { ParticipantScore } from "./game-pilot-repository.interface";
import { placeParticipants } from "./ranking";

// What the answer of the SPEED question won is told as (US-013 CA-6).
const SPEED_WIN = "SPEED_WIN";

export class DefaultGameResultsService implements GameResultsService {
    constructor(private readonly games: GameRepository, private readonly reader: GameResultsReader, private readonly quizOrders: QuizQuestionOrderLookup,
        private readonly uuidValidator: UuidValidator) {
    }

    getResults(id: string): GameResults {
        if (!this.uuidValidator.validate(id)) {
            throw new InvalidUuidError();
        }
        const gameId = gameIdOf(id);
        const game = this.games.getById(gameId);
        if (game === undefined) {
            throw new NotFoundError();
        }
        if (game.status !== "COMPLETED" && game.status !== "IN_ERROR") {
            throw new GameNotCompletedError();
        }
        const questionIds: string[] = this.quizOrders.getById(game.quiz_id)?.question_ids ?? [];
        const questions = questionsOf(questionIds, this.reader.answersOf(gameId));
        return {
            game_id: game.id, quiz_id: game.quiz_id, status: game.status,
            ranking: rankingOf(this.reader.participantScores(gameId)), questions: game.status === "COMPLETED" ? questions : playedOf(questions, this.reader.currentQuestionIndexOf(gameId))
        };
    }
}

// The final ranking by place, then by order for the participants tied (decision #136).
function rankingOf(scores: ParticipantScore[]): FinalRanking[] {
    return placeParticipants(scores.map(score => ({ participant_order: score.order, participant_name: score.name, cumulative_score: score.score, total_time_ms: score.total_time_ms })))
        .map(({ standing, rank }) => ({ rank, order: standing.participant_order, name: standing.participant_name, score: standing.cumulative_score, total_time_ms: standing.total_time_ms }));
}

// Every question of the quiz in its order, with the answers saved for it by participant order.
function questionsOf(questionIds: string[], saved: SavedAnswer[]): QuestionOutcome[] {
    return questionIds.map(questionId => ({ question_id: questionId, answers: saved.filter(answer => answer.question_id === questionId).map(answerOutcomeOf) }));
}

// The questions closed when the game stopped: those before the current one, and the current one when its answers are saved. A SPEED question that nobody won saves
// none: the game that stops right after closing it does not tell that it was played.
function playedOf(questions: QuestionOutcome[], currentIndex: number): QuestionOutcome[] {
    return questions.filter(({ answers }, index) => index < currentIndex || answers.length > 0);
}

function answerOutcomeOf(saved: SavedAnswer): QuestionAnswerOutcome {
    return {
        participant_order: saved.participant_order, answer: toldAnswerOf(saved), time_ms: saved.time_ms, points_earned: saved.points_earned, cumulative_score: saved.cumulative_score
    };
}

function toldAnswerOf({ answer }: SavedAnswer): string | null {
    switch (answer.kind) {
        case "letter":
            return answer.letter;
        case "speed_win":
            return SPEED_WIN;
        case "none":
            return null;
    }
}
