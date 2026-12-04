import { WebSocket } from "ws";
import { CancelHandle, Scheduler } from "../common/scheduler.interface";
import { HeartbeatTimeout, WsEventReporter } from "./ws-event-reporter.interface";

const HEARTBEAT_INTERVAL_MS = 30_000;
const MAX_MISSED_PINGS = 3;
const WS_CLOSE_NORMAL = 1000;
const WS_CLOSE_INTERNAL_ERROR = { code: 1011, reason: "Internal server error." } as const;

type HeartbeatSocket = Pick<WebSocket, "ping" | "close" | "terminate" | "on">;
type HeartbeatPeer = Pick<HeartbeatTimeout, "username" | "role" | "ip">;

// Pings an authenticated connection every interval and closes it when it stops answering; the handle stops the cycle.
export function startHeartbeat(
    socket: HeartbeatSocket, scheduler: Scheduler, reporter: Pick<WsEventReporter, "heartbeatTimeout" | "internalError">, peer: HeartbeatPeer
): CancelHandle {
    let missedPings = 0;
    let next: CancelHandle;
    socket.on("pong", () => {
        missedPings = 0;
    });
    const arm = () => {
        next = scheduler.schedule(tick, HEARTBEAT_INTERVAL_MS);
    };
    const tick = () => {
        // A timer has no caller to catch what the tick throws: the failure is reported and the connection concerned is closed, the process stays up.
        try {
            if (missedPings >= MAX_MISSED_PINGS) {
                reporter.heartbeatTimeout({ ...peer, missedPings });
                socket.close(WS_CLOSE_NORMAL);
                socket.terminate();
                return;
            }
            socket.ping();
            missedPings++;
            arm();
        } catch {
            reporter.internalError(peer.ip);
            socket.close(WS_CLOSE_INTERNAL_ERROR.code, WS_CLOSE_INTERNAL_ERROR.reason);
        }
    };
    arm();
    return { cancel: () => next.cancel() };
}
