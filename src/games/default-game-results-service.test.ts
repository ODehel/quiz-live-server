import { describe, expect, it } from "vitest";
import { NotFoundError } from "../common/not-found-error";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { questionIdOf } from "../questions/question-id";
import { quizIdOf } from "../quizzes/quiz-id";
import { letter, NO_ANSWER, SPEED_WIN } from "../test-support/recorded-answers";
import { DefaultGameResultsService } from "./default-game-results-service";
import { gameIdOf } from "./game-id";
import { GameNotCompletedError } from "./game-not-completed-error";
import { ParticipantScore } from "./game-pilot-repository.interface";
import { GameRepository } from "./game-repository.interface";
import { GameResultsReader, SavedAnswer } from "./game-results-reader.interface";
import { GameStatus } from "./game-status.interface";
import { Game } from "./game.interface";
import { InvalidUuidError } from "../common/invalid-uuid-error";
import { participantOrderOf } from "./participant-order";

const GAME_ID = gameIdOf("019d9a00-0000-7000-8000-000000000001");
const QUIZ_ID = quizIdOf("019d6cdd-30db-7437-ac57-5826c0695222");
const Q1 = questionIdOf("019d6cdd-0000-7000-8000-000000000001");
const Q2 = questionIdOf("019d6cdd-0000-7000-8000-000000000002");
const Q3 = questionIdOf("019d6cdd-0000-7000-8000-000000000003");

function gameWith(status: GameStatus): Game {
    return { id: GAME_ID, quiz_id: QUIZ_ID, status, created_at: "2026-11-28T10:00:00.000Z", last_updated_at: null, participants: [] };
}

function scoreOf(order: number, name: string, score: number, totalTimeMs: number): ParticipantScore {
    return { order: participantOrderOf(order), name, buzzer_sub: null, score, total_time_ms: totalTimeMs };
}

function answerOf(questionId: typeof Q1, order: number, answer: SavedAnswer["answer"], timeMs: number, points: number, cumulative: number): SavedAnswer {
    return { question_id: questionId, participant_order: participantOrderOf(order), answer, time_ms: timeMs, points_earned: points, cumulative_score: cumulative };
}

function serviceOf(game: Game | undefined, scores: ParticipantScore[] = [], answers: SavedAnswer[] = [], questionIds: typeof Q1[] | null = [Q1, Q2, Q3], currentQuestionIndex = 0): DefaultGameResultsService {
    const games = { getById: (id: string) => id === GAME_ID ? game : undefined } as unknown as GameRepository;
    const reader: GameResultsReader = { participantScores: () => scores, answersOf: () => answers, currentQuestionIndexOf: () => currentQuestionIndex };
    return new DefaultGameResultsService(games, reader, { getEvenHidden: () => questionIds === null ? undefined : { question_ids: questionIds } }, new UuidFormatValidator());
}

describe("US-013/CA-1 and CA-2 - DefaultGameResultsService.getResults(id) answers the results of a COMPLETED game", () => {
    it("should answer the game, its quiz, its status, its ranking and its questions", () => {
        const results = serviceOf(gameWith("COMPLETED")).getResults(GAME_ID);

        expect(results).toEqual({ game_id: GAME_ID, quiz_id: QUIZ_ID, status: "COMPLETED", ranking: [], questions: [{ question_id: Q1, answers: [] }, { question_id: Q2, answers: [] }, { question_id: Q3, answers: [] }] });
    });
});

describe("US-013/CA-3 and CA-4 - DefaultGameResultsService.getResults(id) ranks the participants", () => {
    it("should rank by score then by total time, keeping the order and the name, and share a rank between participants tied on both (1, 1, 3), the lower order first", () => {
        const scores = [scoreOf(1, "Alice", 10, 3000), scoreOf(2, "Bob", 30, 6000), scoreOf(3, "Charlie", 30, 6000), scoreOf(4, "Dave", 30, 5000), scoreOf(5, "Eve", 10, 2000)];

        const { ranking } = serviceOf(gameWith("COMPLETED"), scores).getResults(GAME_ID);

        expect(ranking).toEqual([
            { rank: 1, order: 4, name: "Dave", score: 30, total_time_ms: 5000 },
            { rank: 2, order: 2, name: "Bob", score: 30, total_time_ms: 6000 },
            { rank: 2, order: 3, name: "Charlie", score: 30, total_time_ms: 6000 },
            { rank: 4, order: 5, name: "Eve", score: 10, total_time_ms: 2000 },
            { rank: 5, order: 1, name: "Alice", score: 10, total_time_ms: 3000 }
        ]);
    });
});

describe("US-013/CA-5 and CA-6 - DefaultGameResultsService.getResults(id) details every question of the quiz", () => {
    it("should list the questions in the order of the quiz, with the answers of each by participant order: the letter of an MCQ, SPEED_WIN, null for no answer, and none for a SPEED question without a winner", () => {
        const answers = [
            answerOf(Q1, 1, letter("A"), 3200, 10, 10), answerOf(Q1, 2, NO_ANSWER, 30000, 0, 0), answerOf(Q2, 1, SPEED_WIN, 2800, 10, 20)
        ];

        const { questions } = serviceOf(gameWith("COMPLETED"), [], answers).getResults(GAME_ID);

        expect(questions).toEqual([
            {
                question_id: Q1, answers: [
                    { participant_order: 1, answer: "A", time_ms: 3200, points_earned: 10, cumulative_score: 10 },
                    { participant_order: 2, answer: null, time_ms: 30000, points_earned: 0, cumulative_score: 0 }
                ]
            },
            { question_id: Q2, answers: [{ participant_order: 1, answer: "SPEED_WIN", time_ms: 2800, points_earned: 10, cumulative_score: 20 }] },
            { question_id: Q3, answers: [] }
        ]);
    });
});

describe("US-013/CA-10 - DefaultGameResultsService.getResults(id) answers a COMPLETED game with no question played", () => {
    it("should answer every participant at score 0 and no question", () => {
        const scores = [scoreOf(1, "Alice", 0, 0), scoreOf(2, "Bob", 0, 0)];

        const { ranking, questions } = serviceOf(gameWith("COMPLETED"), scores, [], []).getResults(GAME_ID);

        expect(ranking).toEqual([{ rank: 1, order: 1, name: "Alice", score: 0, total_time_ms: 0 }, { rank: 1, order: 2, name: "Bob", score: 0, total_time_ms: 0 }]);
        expect(questions).toEqual([]);
    });
});

describe("US-013/CA-10 - DefaultGameResultsService.getResults(id) reads a quiz that is not stored as a quiz with no question", () => {
    it("should answer no question, the ranking staying that of the participants", () => {
        const { ranking, questions } = serviceOf(gameWith("COMPLETED"), [scoreOf(1, "Alice", 0, 0)], [], null).getResults(GAME_ID);

        expect(ranking).toHaveLength(1);
        expect(questions).toEqual([]);
    });
});

describe("US-013/CA-17 - DefaultGameResultsService.getResults(id) answers the partial results of a game IN_ERROR", () => {
    it("should answer the status IN_ERROR and the ranking on the scores saved before the error", () => {
        const { status, ranking } = serviceOf(gameWith("IN_ERROR"), [scoreOf(1, "Alice", 10, 3000), scoreOf(2, "Bob", 20, 4000)]).getResults(GAME_ID);

        expect(status).toBe("IN_ERROR");
        expect(ranking).toEqual([{ rank: 1, order: 2, name: "Bob", score: 20, total_time_ms: 4000 }, { rank: 2, order: 1, name: "Alice", score: 10, total_time_ms: 3000 }]);
    });
});

describe("US-013/CA-18 and CA-19 - DefaultGameResultsService.getResults(id) lists the questions played before the error only", () => {
    it("should list the questions before the current one, a SPEED question without a winner included, and leave out the current one when nothing is saved for it", () => {
        const { questions } = serviceOf(gameWith("IN_ERROR"), [], [answerOf(Q1, 1, letter("A"), 3200, 10, 10)], [Q1, Q2, Q3], 2).getResults(GAME_ID);

        expect(questions).toEqual([
            { question_id: Q1, answers: [{ participant_order: 1, answer: "A", time_ms: 3200, points_earned: 10, cumulative_score: 10 }] },
            { question_id: Q2, answers: [] }
        ]);
    });

    it("should list the current question too when its answers were saved before the error", () => {
        const { questions } = serviceOf(gameWith("IN_ERROR"), [], [answerOf(Q2, 1, SPEED_WIN, 2800, 10, 10)], [Q1, Q2, Q3], 1).getResults(GAME_ID);

        expect(questions).toEqual([{ question_id: Q1, answers: [] }, { question_id: Q2, answers: [{ participant_order: 1, answer: "SPEED_WIN", time_ms: 2800, points_earned: 10, cumulative_score: 10 }] }]);
    });
});

describe("US-013/CA-7, CA-8 and CA-9 - DefaultGameResultsService.getResults(id) refuses what has no results", () => {
    it.each(["PENDING", "OPEN", "QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED", "QUESTION_CLOSED"] as const)("should refuse a game that is %s, with GameNotCompletedError", status => {
        expect(() => serviceOf(gameWith(status)).getResults(GAME_ID)).toThrow(GameNotCompletedError);
    });

    it("should refuse an id that no game has, with NotFoundError", () => {
        expect(() => serviceOf(undefined).getResults("019d9a00-0000-7000-8000-000000000099")).toThrow(NotFoundError);
    });

    it("should refuse a malformed id, with InvalidUuidError, before looking for the game", () => {
        expect(() => serviceOf(gameWith("COMPLETED")).getResults("not-a-uuid")).toThrow(InvalidUuidError);
    });
});
