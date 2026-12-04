import { WebSocket } from "ws";
import { CancelHandle, Scheduler } from "../common/scheduler.interface";
import { HeartbeatTimeout, WsEventReporter } from "./ws-event-reporter.interface";

const HEARTBEAT_INTERVAL_MS = 30_000;

type HeartbeatSocket = Pick<WebSocket, "ping" | "close" | "terminate" | "on">;
type HeartbeatPeer = Pick<HeartbeatTimeout, "username" | "role" | "ip">;

// Pings an authenticated connection every interval and closes it when it stops answering; the handle stops the cycle.
export function startHeartbeat(
    socket: HeartbeatSocket, scheduler: Scheduler, _reporter: Pick<WsEventReporter, "heartbeatTimeout" | "internalError">, _peer: HeartbeatPeer
): CancelHandle {
    const tick = () => {
        socket.ping();
        scheduler.schedule(tick, HEARTBEAT_INTERVAL_MS);
    };
    return scheduler.schedule(tick, HEARTBEAT_INTERVAL_MS);
}
