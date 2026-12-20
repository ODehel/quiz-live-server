import { BuzzerSub, BuzzingBuzzer } from "./buzzer-sub";
import { ParticipantOrder } from "./participant-order";
import { TimeLimit } from "./time-limit";

// A buzz on a SPEED question: the buzzer, its username, the participant it is assigned to, and the time the timer had run when it buzzed, the suspensions not counted.
export interface Buzz {
    sub: BuzzerSub;
    username: string;
    participant_order: ParticipantOrder;
    participant_name: string;
    time_ms: number;
}

// What the hub keeps in memory about the SPEED question open now: the time its timer has run, the buzz that holds it and the buzzers invalidated so far.
export class SpeedQuestion {
    private ranBeforeMs = 0;
    private runningSince: Date;
    private lockedBuzz: Buzz | undefined;
    private readonly invalidated: Buzz[] = [];

    constructor(readonly startedAt: Date, readonly timeLimit: TimeLimit) {
        this.runningSince = startedAt;
    }

    // The buzz that holds the question; undefined while the question is open to the buzzes.
    lockedOn(): Buzz | undefined {
        return this.lockedBuzz;
    }

    hasInvalidated(sub: BuzzerSub): boolean {
        return this.invalidated.some(buzz => buzz.sub === sub);
    }

    // The buzzers invalidated, the first invalidated first.
    invalidatedBuzzes(): readonly Buzz[] {
        return this.invalidated;
    }

    // The question is locked on the buzzer; its time is what the timer ran before the buzz, and a timer suspended meanwhile runs no more.
    lock({ sub, username }: BuzzingBuzzer, participant: { order: ParticipantOrder, name: string }, now: Date): Buzz {
        this.lockedBuzz = { sub, username, participant_order: participant.order, participant_name: participant.name, time_ms: this.ranBeforeMs + now.getTime() - this.runningSince.getTime() };
        return this.lockedBuzz;
    }

    // What is left of the time limit at the date, the suspensions not counted: the timer is stopped while a buzz holds the question.
    remainingMs(now: Date): number {
        const ranMs = this.lockedBuzz?.time_ms ?? this.ranBeforeMs + now.getTime() - this.runningSince.getTime();
        return this.timeLimit.milliseconds - ranMs;
    }

    // What is left of the time limit when the timer stopped on the buzz.
    remainingMsAt(buzz: Buzz): number {
        return this.timeLimit.milliseconds - buzz.time_ms;
    }

    // The buzz is invalidated and the timer runs again from the date, with what it had run when it stopped.
    reopen(buzz: Buzz, now: Date): void {
        this.invalidated.push(buzz);
        this.lockedBuzz = undefined;
        this.ranBeforeMs = buzz.time_ms;
        this.runningSince = now;
    }
}
