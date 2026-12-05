import { WebSocket } from "ws";
import { Clock } from "../common/clock.interface";
import { CancelHandle, Scheduler } from "../common/scheduler.interface";
import { ClientIdentity, WsEventReporter } from "./ws-event-reporter.interface";

const MAX_TIMER_DELAY_MS = 2_147_483_647;
const MILLISECONDS = 1000;

// Who holds a token on an authenticated connection, its address, and the expiration of its token in seconds since the epoch.
export type TokenHolder = ClientIdentity & { ip: string, expiration: number };

// Runs the action once the clock reaches the deadline, at once when it already has (US-021, calcul des délais). The delay of a timer is capped at the ceiling of
// setTimeout and the deadline is compared to the clock again when a timer expires: the action never runs early (decision #165, point 2). A timer has no caller to
// catch what the action throws: the failure is called instead, and the process stays up. The handle cancels the timer to come.
function runAtDeadline(scheduler: Scheduler, clock: Clock, deadlineMs: number, action: () => void, failure: () => void): CancelHandle {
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

// Runs the action the given seconds before the token of the holder expires, on a connection still open; what it throws is reported as an internal error.
// The handle stops it.
export function runBeforeTokenExpiry(
    socket: Pick<WebSocket, "readyState">, scheduler: Scheduler, clock: Clock, reporter: Pick<WsEventReporter, "internalError">, holder: TokenHolder, leadSeconds: number, action: () => void
): CancelHandle {
    return runAtDeadline(scheduler, clock, (holder.expiration - leadSeconds) * MILLISECONDS, () => {
        if (socket.readyState !== WebSocket.OPEN) {
            return;
        }
        action();
    }, () => reporter.internalError(holder.ip));
}
