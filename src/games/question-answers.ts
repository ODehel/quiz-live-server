// What the hub keeps in memory about the question open now: when its choices were revealed.
export class QuestionAnswers {
    constructor(private readonly startedAt: Date) {
    }

    // The milliseconds from the reveal of the choices to the given date.
    elapsedAt(now: Date): number {
        return now.getTime() - this.startedAt.getTime();
    }
}
