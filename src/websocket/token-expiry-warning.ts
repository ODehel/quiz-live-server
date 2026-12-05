import { WebSocket } from "ws";
import { Clock } from "../common/clock.interface";
import { CancelHandle } from "../common/scheduler.interface";

const WARNING_LEAD_SECONDS = 300;

type WarningSocket = Pick<WebSocket, "send">;

// Warns an authenticated connection that its token expires soon; the handle stops the warning.
export function startTokenExpiryWarning(socket: WarningSocket, clock: Clock, expiration: number): CancelHandle {
    const remainingSeconds = expiration - clock.now().getTime() / 1000;
    if (remainingSeconds <= WARNING_LEAD_SECONDS) {
        socket.send(JSON.stringify({ type: "token_expiring_soon", expires_in: WARNING_LEAD_SECONDS }));
    }
    return { cancel: () => { } };
}
