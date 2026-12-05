import { Clock } from "../common/clock.interface";
import { CancelHandle, Scheduler } from "../common/scheduler.interface";

const MAX_TIMER_DELAY_MS = 2_147_483_647;

// Runs the action once the clock reaches the deadline, at once when it already has (US-021, calcul des délais). The delay of a timer is capped at the ceiling of
// setTimeout and the deadline is compared to the clock again when a timer expires: the action never runs early (decision #165, point 2). A timer has no caller to
// catch what the action throws: the failure is called instead, and the process stays up. The handle cancels the timer to come.
export function runAtDeadline(scheduler: Scheduler, clock: Clock, deadlineMs: number, action: () => void, failure: () => void): CancelHandle {
    let next: CancelHandle | undefined;
    const check = () => {
        try {
            const leftMs = deadlineMs - clock.now().getTime();
            if (leftMs > 0) {
                next = scheduler.schedule(check, Math.min(leftMs, MAX_TIMER_DELAY_MS));
                return;
            }
            action();
        } catch {
            failure();
        }
    };
    check();
    return { cancel: () => next?.cancel() };
}
