import { WebSocket } from "ws";
import { Clock } from "../common/clock.interface";
import { CancelHandle, Scheduler } from "../common/scheduler.interface";
import { WS_CLOSE_TOKEN_EXPIRED } from "./ws-close-codes";
import { WsEventReporter } from "./ws-event-reporter.interface";

const MILLISECONDS = 1000;

type ExpiringSocket = Pick<WebSocket, "send" | "close" | "readyState">;
type TokenHolder = { username: string, role: string, ip: string, expiration: number };

// Closes an authenticated connection when its token expires; the handle stops the expiry.
export function startTokenExpiry(
    socket: ExpiringSocket, scheduler: Scheduler, clock: Clock, reporter: Pick<WsEventReporter, "internalError">, holder: TokenHolder
): CancelHandle {
    return scheduler.schedule(() => {
        socket.send(JSON.stringify({ type: "token_expired" }));
        socket.close(WS_CLOSE_TOKEN_EXPIRED.code, WS_CLOSE_TOKEN_EXPIRED.reason);
    }, holder.expiration * MILLISECONDS - clock.now().getTime());
}
