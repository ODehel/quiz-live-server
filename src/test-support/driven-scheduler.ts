import { vi } from "vitest";
import { CancelHandle, Scheduler } from "../common/scheduler.interface";

// A timer handed to the scheduler: the test lets it expire by calling the callback, and checks its delay and its cancellation.
export interface DrivenTimer {
    callback: () => void;
    delayMs: number;
    cancel: ReturnType<typeof vi.fn>;
}

// A Scheduler that runs nothing by itself: every callback handed to it is a timer, kept in the order of the calls.
export class DrivenScheduler implements Scheduler {
    readonly timers: DrivenTimer[] = [];

    schedule(callback: () => void, delayMs: number): CancelHandle {
        const cancel = vi.fn();
        this.timers.push({ callback, delayMs, cancel });
        return { cancel };
    }

    // The timer handed to the scheduler as the index-th call.
    timer(index: number): DrivenTimer {
        const found = this.timers[index];
        if (found === undefined) {
            throw new Error(`no timer was scheduled as call ${index}`);
        }
        return found;
    }
}
