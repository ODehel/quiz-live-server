import { WebSocket } from "ws";
import { Clock } from "../common/clock.interface";
import { CancelHandle, Scheduler } from "../common/scheduler.interface";
import { TokenExpiringSoon, WsEventReporter } from "./ws-event-reporter.interface";

const WARNING_LEAD_SECONDS = 300;
const MILLISECONDS = 1000;

type WarningSocket = Pick<WebSocket, "send">;
type TokenHolder = Pick<TokenExpiringSoon, "username" | "role"> & { ip: string, expiration: number };

// Warns an authenticated connection that its token expires soon; the handle stops the warning.
export function startTokenExpiryWarning(
    socket: WarningSocket, scheduler: Scheduler, clock: Clock, reporter: Pick<WsEventReporter, "tokenExpiringSoon">, holder: TokenHolder
): CancelHandle {
    const remainingSeconds = holder.expiration - clock.now().getTime() / 1000;
    const send = () => {
        socket.send(JSON.stringify({ type: "token_expiring_soon", expires_in: WARNING_LEAD_SECONDS }));
        reporter.tokenExpiringSoon({ username: holder.username, role: holder.role, expiresIn: WARNING_LEAD_SECONDS });
    };
    if (remainingSeconds <= WARNING_LEAD_SECONDS) {
        send();
        return { cancel: () => { } };
    }
    return scheduler.schedule(send, (remainingSeconds - WARNING_LEAD_SECONDS) * MILLISECONDS);
}
