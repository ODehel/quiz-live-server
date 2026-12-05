import { WebSocket } from "ws";
import { Clock } from "../common/clock.interface";
import { CancelHandle, Scheduler } from "../common/scheduler.interface";
import { TokenExpiringSoon, WsEventReporter } from "./ws-event-reporter.interface";

const WARNING_LEAD_SECONDS = 300;
const MAX_TIMER_DELAY_MS = 2_147_483_647;
const MILLISECONDS = 1000;
const WARNING_LEAD_MS = WARNING_LEAD_SECONDS * MILLISECONDS;

type WarningSocket = Pick<WebSocket, "send" | "readyState">;
type TokenHolder = Pick<TokenExpiringSoon, "username" | "role"> & { ip: string, expiration: number };

// Warns an authenticated connection that its token expires soon; the handle stops the warning.
export function startTokenExpiryWarning(
    socket: WarningSocket, scheduler: Scheduler, clock: Clock, reporter: Pick<WsEventReporter, "tokenExpiringSoon" | "internalError">, holder: TokenHolder
): CancelHandle {
    const untilWarning = () => holder.expiration * MILLISECONDS - clock.now().getTime() - WARNING_LEAD_MS;
    let next: CancelHandle | undefined;
    const arm = () => {
        next = scheduler.schedule(check, Math.min(untilWarning(), MAX_TIMER_DELAY_MS));
    };
    const check = () => {
        // A timer has no caller to catch what the warning throws: the failure is reported and the connection stays, the heartbeat finds out a dead peer.
        try {
            if (untilWarning() > 0) {
                arm();
                return;
            }
            if (socket.readyState !== WebSocket.OPEN) {
                return;
            }
            socket.send(JSON.stringify({ type: "token_expiring_soon", expires_in: WARNING_LEAD_SECONDS }));
            reporter.tokenExpiringSoon({ username: holder.username, role: holder.role, expiresIn: WARNING_LEAD_SECONDS });
        } catch {
            reporter.internalError(holder.ip);
        }
    };
    check();
    return { cancel: () => next?.cancel() };
}
