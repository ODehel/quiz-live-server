import { WebSocket } from "ws";
import { CancelHandle, Scheduler } from "../common/scheduler.interface";
import { HeartbeatTimeout, WsEventReporter } from "./ws-event-reporter.interface";

const HEARTBEAT_INTERVAL_MS = 30_000;
const MAX_MISSED_PINGS = 3;
const WS_CLOSE_NORMAL = 1000;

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
        if (missedPings >= MAX_MISSED_PINGS) {
            reporter.heartbeatTimeout({ ...peer, missedPings });
            socket.close(WS_CLOSE_NORMAL);
            socket.terminate();
            return;
        }
        socket.ping();
        missedPings++;
        arm();
    };
    arm();
    return { cancel: () => next.cancel() };
}
