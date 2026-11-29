import { AnswerValue } from "./game-pilot.interface";

const ANSWER_VALUES: readonly unknown[] = ["A", "B", "C", "D"];

export function isAnswerValue(value: unknown): value is AnswerValue {
    return ANSWER_VALUES.includes(value);
}

// What the hub keeps in memory about the question open now: when its choices were revealed and which participants have answered it.
export class QuestionAnswers {
    private readonly answered = new Set<number>();

    constructor(private readonly startedAt: Date) {
    }

    hasAnswered(participantOrder: number): boolean {
        return this.answered.has(participantOrder);
    }

    recordAnswerOf(participantOrder: number): void {
        this.answered.add(participantOrder);
    }

    // The milliseconds from the reveal of the choices to the given date.
    elapsedAt(now: Date): number {
        return now.getTime() - this.startedAt.getTime();
    }
}
