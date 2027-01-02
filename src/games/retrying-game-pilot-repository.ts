import { Pause } from "../common/pause.interface";
import { BuzzerParticipant, GamePilotRepository, ParticipantScore, PilotedGame, QuestionResult, SavedResult } from "./game-pilot-repository.interface";
import { BuzzerSub } from "./buzzer-sub";
import { GameId } from "./game-id";
import { GameInErrorError } from "./game-in-error-error";
import { InvalidTransitionError } from "./invalid-transition-error";
import { NotFoundError } from "../common/not-found-error";
import { TransitionTarget } from "./game-status.interface";
import { ParticipantOrder } from "./participant-order";
import { QuestionId } from "../questions/question-id";

const ATTEMPTS = 3;
const FIRST_DELAY_MS = 100;

// Every write of the pilot is tried up to three times, waiting 100 ms then 200 ms between two attempts. When the third fails, the game is put in IN_ERROR with the date of the
// write and GameInErrorError is thrown; when it cannot be put in IN_ERROR either, the failure of the save is thrown as it is. The reads go through as they are.
// A write that the game refuses is no failure of the save: it is thrown at once, and the game stays as it is.
export class RetryingGamePilotRepository implements GamePilotRepository {
    constructor(private readonly repository: GamePilotRepository, private readonly pause: Pause) {
    }

    getActive(): PilotedGame | undefined {
        return this.repository.getActive();
    }

    getLast(): PilotedGame | undefined {
        return this.repository.getLast();
    }

    transition(id: GameId, status: TransitionTarget, updatedAt: string): void {
        this.write(id, updatedAt, () => this.repository.transition(id, status, updatedAt));
    }

    moveToQuestion(id: GameId, index: number, updatedAt: string): void {
        this.write(id, updatedAt, () => this.repository.moveToQuestion(id, index, updatedAt));
    }

    participantOfBuzzer(gameId: GameId, sub: BuzzerSub): BuzzerParticipant | undefined {
        return this.repository.participantOfBuzzer(gameId, sub);
    }

    participantScores(gameId: GameId): ParticipantScore[] {
        return this.repository.participantScores(gameId);
    }

    savedResultOf(gameId: GameId, questionId: QuestionId, participantOrder: ParticipantOrder): SavedResult {
        return this.repository.savedResultOf(gameId, questionId, participantOrder);
    }

    closeQuestion(gameId: GameId, results: QuestionResult[], closedAt: string): void {
        this.write(gameId, closedAt, () => this.repository.closeQuestion(gameId, results, closedAt));
    }

    private write(gameId: GameId, at: string, attempt: () => void): void {
        for (let tried = 1; ; tried++) {
            try {
                attempt();
                return;
            } catch (failure) {
                if (isRefusal(failure)) {
                    throw failure;
                }
                if (tried === ATTEMPTS) {
                    this.putInError(gameId, at, failure);
                }
                this.pause.for(FIRST_DELAY_MS * 2 ** (tried - 1));
            }
        }
    }

    private putInError(gameId: GameId, at: string, failure: unknown): never {
        try {
            this.repository.transition(gameId, "IN_ERROR", at);
        } catch {
            throw failure;
        }
        throw new GameInErrorError(gameId, failure);
    }
}

function isRefusal(failure: unknown): boolean {
    return failure instanceof InvalidTransitionError || failure instanceof NotFoundError;
}
