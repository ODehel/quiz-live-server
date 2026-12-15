// The time limit of a question: given in seconds, as the quiz stores it and the buzzers are told it, and read in milliseconds by the timer.
export class TimeLimit {
    private constructor(private readonly secondsGiven: number) {}

    static ofSeconds(seconds: number): TimeLimit {
        return new TimeLimit(seconds);
    }

    get milliseconds(): number {
        return this.secondsGiven * 1000;
    }
}
