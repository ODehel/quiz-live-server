const ANSWER_VALUES = ["A", "B", "C", "D"] as const;

export type AnswerValue = typeof ANSWER_VALUES[number];

export function isAnswerValue(value: unknown): value is AnswerValue {
    return ANSWER_VALUES.some(answer => answer === value);
}

// What the hub keeps in memory about the question open now: when its choices were revealed, which participants have answered it, whether its timer is over and whether the admin was told that every required player has answered.
export class QuestionAnswers {
    private readonly answered = new Set<number>();
    private expired = false;
    private completionAnnounced = false;

    constructor(private readonly startedAt: Date) {
    }

    // The timer of the question is over: nothing is recorded for it any more.
    expire(): void {
        this.expired = true;
    }

    isExpired(): boolean {
        return this.expired;
    }

    hasAnswered(participantOrder: number): boolean {
        return this.answered.has(participantOrder);
    }

    recordAnswerOf(participantOrder: number): void {
        this.answered.add(participantOrder);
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
