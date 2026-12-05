import { WebSocket } from "ws";
import { Clock } from "../common/clock.interface";
import { CancelHandle, Scheduler } from "../common/scheduler.interface";
import { runAtDeadline } from "./token-deadline";
import { TokenExpiringSoon, WsEventReporter } from "./ws-event-reporter.interface";

const WARNING_LEAD_SECONDS = 300;
const MILLISECONDS = 1000;
const WARNING_LEAD_MS = WARNING_LEAD_SECONDS * MILLISECONDS;

type WarningSocket = Pick<WebSocket, "send" | "readyState">;
type TokenHolder = Pick<TokenExpiringSoon, "username" | "role"> & { ip: string, expiration: number };

// Warns an authenticated connection that its token expires soon; the handle stops the warning.
// What the warning throws is reported and the connection stays: the heartbeat finds out a dead peer.
export function startTokenExpiryWarning(
    socket: WarningSocket, scheduler: Scheduler, clock: Clock, reporter: Pick<WsEventReporter, "tokenExpiringSoon" | "internalError">, holder: TokenHolder
): CancelHandle {
    return runAtDeadline(scheduler, clock, holder.expiration * MILLISECONDS - WARNING_LEAD_MS, () => {
        if (socket.readyState !== WebSocket.OPEN) {
            return;
        }
        socket.send(JSON.stringify({ type: "token_expiring_soon", expires_in: WARNING_LEAD_SECONDS }));
        reporter.tokenExpiringSoon({ username: holder.username, role: holder.role, expiresIn: WARNING_LEAD_SECONDS });
    }, () => reporter.internalError(holder.ip));
}
