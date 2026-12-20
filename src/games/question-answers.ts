import { ParticipantOrder } from "./participant-order";

const ANSWER_VALUES = ["A", "B", "C", "D"] as const;

export type AnswerValue = typeof ANSWER_VALUES[number];

export function isAnswerValue(value: unknown): value is AnswerValue {
    return ANSWER_VALUES.some(answer => answer === value);
}

// The letter of the proposition that is the correct answer of a question, undefined when none is; the text of the answer is matched without regard to case, as US-005 CA-10 stores it.
export function correctAnswerOf(choices: string[], correctAnswer: string): AnswerValue | undefined {
    return ANSWER_VALUES[choices.findIndex(choice => choice.toLowerCase() === correctAnswer.toLowerCase())];
}

export interface GivenAnswer {
    answer: AnswerValue;
    time_ms: number;
}

// What the hub keeps in memory about the question open now: when its choices were revealed, what each participant who has answered it said and how fast, whether its timer is over and whether the admin was told that every required player has answered.
export class QuestionAnswers {
    private readonly answers = new Map<ParticipantOrder, GivenAnswer>();
    private expired = false;
    private completionAnnounced = false;

    constructor(readonly startedAt: Date) {
    }

    // The timer of the question is over: nothing is recorded for it any more.
    expire(): void {
        this.expired = true;
    }

    isExpired(): boolean {
        return this.expired;
    }

    hasAnswered(participantOrder: ParticipantOrder): boolean {
        return this.answers.has(participantOrder);
    }

    // True when every one of the participants has answered, which is vacuously so for none.
    haveAllAnswered(participantOrders: ParticipantOrder[]): boolean {
        return participantOrders.every(order => this.hasAnswered(order));
    }

    answerOf(participantOrder: ParticipantOrder): GivenAnswer | undefined {
        return this.answers.get(participantOrder);
    }

    recordAnswerOf(participantOrder: ParticipantOrder, answer: AnswerValue, timeMs: number): void {
        this.answers.set(participantOrder, { answer, time_ms: timeMs });
    }

    // True the first time it is called for the question, false afterwards: the admin is told once that every required player has answered.
    announceCompletion(): boolean {
        const first = !this.completionAnnounced;
        this.completionAnnounced = true;
        return first;
    }

    // The milliseconds from the reveal of the choices to the given date.
    elapsedAt(now: Date): number {
        return now.getTime() - this.startedAt.getTime();
    }
}
