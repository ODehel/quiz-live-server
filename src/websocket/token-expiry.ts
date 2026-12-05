import { WebSocket } from "ws";
import { Clock } from "../common/clock.interface";
import { CancelHandle, Scheduler } from "../common/scheduler.interface";
import { runAtDeadline } from "./token-deadline";
import { WS_CLOSE_TOKEN_EXPIRED } from "./ws-close-codes";
import { ConnectionExpired, WsEventReporter } from "./ws-event-reporter.interface";

const MILLISECONDS = 1000;

type ExpiringSocket = Pick<WebSocket, "send" | "close" | "readyState">;
type TokenHolder = ConnectionExpired & { ip: string, expiration: number };

// Closes an authenticated connection when its token expires; the handle stops the expiry.
export function startTokenExpiry(
    socket: ExpiringSocket, scheduler: Scheduler, clock: Clock, reporter: Pick<WsEventReporter, "connectionExpired" | "internalError">, holder: TokenHolder
): CancelHandle {
    return runAtDeadline(scheduler, clock, holder.expiration * MILLISECONDS, () => {
        if (socket.readyState !== WebSocket.OPEN) {
            return;
        }
        socket.send(JSON.stringify({ type: "token_expired" }));
        socket.close(WS_CLOSE_TOKEN_EXPIRED.code, WS_CLOSE_TOKEN_EXPIRED.reason);
        reporter.connectionExpired({ username: holder.username, role: holder.role });
    }, () => reporter.internalError(holder.ip));
}
