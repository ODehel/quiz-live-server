import { WebSocket } from "ws";
import { Clock } from "../common/clock.interface";
import { CancelHandle, Scheduler } from "../common/scheduler.interface";
import { runBeforeTokenExpiry, TokenHolder } from "./token-deadline";
import { WS_CLOSE_TOKEN_EXPIRED } from "./ws-close-codes";
import { WsEventReporter } from "./ws-event-reporter.interface";

type ExpiringSocket = Pick<WebSocket, "send" | "close" | "readyState">;

// Closes an authenticated connection when its token expires; the handle stops the expiry.
export function startTokenExpiry(
    socket: ExpiringSocket, scheduler: Scheduler, clock: Clock, reporter: Pick<WsEventReporter, "connectionExpired" | "internalError">, holder: TokenHolder
): CancelHandle {
    return runBeforeTokenExpiry(socket, scheduler, clock, reporter, holder, 0, () => {
        sendTokenExpired(socket, reporter, holder.ip);
        socket.close(WS_CLOSE_TOKEN_EXPIRED.code, WS_CLOSE_TOKEN_EXPIRED.reason);
        reporter.connectionExpired({ username: holder.username, role: holder.role });
    });
}

// The announcement is a courtesy: the close in 4002 follows whatever the send does, and a failed send is reported as an internal error.
function sendTokenExpired(socket: Pick<ExpiringSocket, "send">, reporter: Pick<WsEventReporter, "internalError">, ip: string): void {
    try {
        socket.send(JSON.stringify({ type: "token_expired" }));
    } catch {
        reporter.internalError(ip);
    }
}
