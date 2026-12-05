import { WebSocket } from "ws";
import { Clock } from "../common/clock.interface";
import { CancelHandle, Scheduler } from "../common/scheduler.interface";
import { WS_CLOSE_TOKEN_EXPIRED } from "./ws-close-codes";
import { ConnectionExpired, WsEventReporter } from "./ws-event-reporter.interface";

const MAX_TIMER_DELAY_MS = 2_147_483_647;
const MILLISECONDS = 1000;

type ExpiringSocket = Pick<WebSocket, "send" | "close" | "readyState">;
type TokenHolder = ConnectionExpired & { ip: string, expiration: number };

// Closes an authenticated connection when its token expires; the handle stops the expiry.
export function startTokenExpiry(
    socket: ExpiringSocket, scheduler: Scheduler, clock: Clock, reporter: Pick<WsEventReporter, "connectionExpired" | "internalError">, holder: TokenHolder
): CancelHandle {
    const untilExpiry = () => holder.expiration * MILLISECONDS - clock.now().getTime();
    let next: CancelHandle | undefined;
    const arm = () => {
        next = scheduler.schedule(check, Math.min(untilExpiry(), MAX_TIMER_DELAY_MS));
    };
    const check = () => {
        // A timer has no caller to catch what the expiry throws: the failure is reported, the process stays up.
        try {
            if (untilExpiry() > 0) {
                arm();
                return;
            }
            if (socket.readyState !== WebSocket.OPEN) {
                return;
            }
            socket.send(JSON.stringify({ type: "token_expired" }));
            socket.close(WS_CLOSE_TOKEN_EXPIRED.code, WS_CLOSE_TOKEN_EXPIRED.reason);
            reporter.connectionExpired({ username: holder.username, role: holder.role });
        } catch {
            reporter.internalError(holder.ip);
        }
    };
    check();
    return { cancel: () => next?.cancel() };
}
