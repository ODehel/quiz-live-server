import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DrivenScheduler } from "../test-support/driven-scheduler";
import { startHeartbeat } from "./heartbeat";
import { WsEventReporter } from "./ws-event-reporter.interface";

type HeartbeatSocket = Parameters<typeof startHeartbeat>[0];

const PEER = { username: "quiz_buzzer_01", role: "buzzer", ip: "192.168.1.50" };

describe("Heartbeat", () => {
    let socket: HeartbeatSocket & EventEmitter;
    let reporter: Pick<WsEventReporter, "heartbeatTimeout" | "internalError">;
    let scheduler: DrivenScheduler;

    beforeEach(() => {
        socket = Object.assign(new EventEmitter(), { ping: vi.fn(), close: vi.fn(), terminate: vi.fn() }) as unknown as HeartbeatSocket & EventEmitter;
        reporter = { heartbeatTimeout: vi.fn(), internalError: vi.fn() };
        scheduler = new DrivenScheduler();
    });

    it("US-015/CA-1 waits 30 seconds before the first ping, and sends none when it starts", () => {
        startHeartbeat(socket, scheduler, reporter, PEER);

        expect(scheduler.timers.map(scheduledTimer => scheduledTimer.delayMs)).toEqual([30_000]);
        expect(socket.ping).not.toHaveBeenCalled();
    });

    it("US-015/CA-4 sends a ping when a tick comes, then waits 30 seconds again", () => {
        startHeartbeat(socket, scheduler, reporter, PEER);

        scheduler.timer(0).callback();

        expect(socket.ping).toHaveBeenCalledOnce();
        expect(scheduler.timers.map(scheduledTimer => scheduledTimer.delayMs)).toEqual([30_000, 30_000]);
    });

    it("US-015/CA-3 cancels, when it is stopped, the timer of the tick to come and no other", () => {
        const heartbeat = startHeartbeat(socket, scheduler, reporter, PEER);
        scheduler.timer(0).callback();
        scheduler.timer(1).callback();

        heartbeat.cancel();

        expect(scheduler.timer(2).cancel).toHaveBeenCalledOnce();
        expect(scheduler.timer(0).cancel).not.toHaveBeenCalled();
        expect(scheduler.timer(1).cancel).not.toHaveBeenCalled();
    });

    it("US-015/CA-7 closes the connection in 1000 and terminates it, instead of a fourth ping, when three pings went unanswered, and ticks no more", () => {
        startHeartbeat(socket, scheduler, reporter, PEER);
        [0, 1, 2].forEach(index => scheduler.timer(index).callback());
        expect(socket.close).not.toHaveBeenCalled();

        scheduler.timer(3).callback();

        expect(socket.ping).toHaveBeenCalledTimes(3);
        expect(socket.close).toHaveBeenCalledExactlyOnceWith(1000);
        expect(socket.terminate).toHaveBeenCalledOnce();
        expect(scheduler.timers).toHaveLength(4);
    });

    it("US-015/CA-5 counts the missed pings again from zero when a pong comes: the connection is closed after three more unanswered pings, not before", () => {
        startHeartbeat(socket, scheduler, reporter, PEER);
        [0, 1, 2].forEach(index => scheduler.timer(index).callback());

        socket.emit("pong");
        [3, 4, 5].forEach(index => scheduler.timer(index).callback());
        expect(socket.close).not.toHaveBeenCalled();
        expect(socket.ping).toHaveBeenCalledTimes(6);
        scheduler.timer(6).callback();

        expect(socket.close).toHaveBeenCalledOnce();
        expect(socket.ping).toHaveBeenCalledTimes(6);
    });

    it("US-015/CA-8 reports the timeout, with the username, the role, the IP and three missed pings, before it closes the connection", () => {
        startHeartbeat(socket, scheduler, reporter, PEER);
        [0, 1, 2, 3].forEach(index => scheduler.timer(index).callback());

        expect(reporter.heartbeatTimeout).toHaveBeenCalledExactlyOnceWith({ ...PEER, missedPings: 3 });
        const reported = vi.mocked(reporter.heartbeatTimeout).mock.invocationCallOrder[0] ?? Infinity;
        expect(reported).toBeLessThan(vi.mocked(socket.close).mock.invocationCallOrder[0] ?? 0);
    });

    it("US-015/CA-8 reports nothing as long as the connection answers", () => {
        startHeartbeat(socket, scheduler, reporter, PEER);
        [0, 1, 2].forEach(index => scheduler.timer(index).callback());

        expect(reporter.heartbeatTimeout).not.toHaveBeenCalled();
    });

    it("US-015/CA-12 reports an internal error, closes the connection in 1011 and ticks no more when the ping throws, without letting the exception out of the timer", () => {
        vi.mocked(socket.ping).mockImplementation(() => { throw new Error("socket broken"); });
        startHeartbeat(socket, scheduler, reporter, PEER);

        expect(() => scheduler.timer(0).callback()).not.toThrow();

        expect(reporter.internalError).toHaveBeenCalledExactlyOnceWith(PEER.ip);
        expect(socket.close).toHaveBeenCalledExactlyOnceWith(1011, "Internal server error.");
        expect(scheduler.timers).toHaveLength(1);
    });

    it("US-015/CA-12 reports an internal error and closes the connection in 1011, not in 1000, when the report of the timeout throws", () => {
        vi.mocked(reporter.heartbeatTimeout).mockImplementation(() => { throw new Error("logger broken"); });
        startHeartbeat(socket, scheduler, reporter, PEER);
        [0, 1, 2].forEach(index => scheduler.timer(index).callback());

        expect(() => scheduler.timer(3).callback()).not.toThrow();

        expect(reporter.internalError).toHaveBeenCalledExactlyOnceWith(PEER.ip);
        expect(socket.close).toHaveBeenCalledExactlyOnceWith(1011, "Internal server error.");
    });
});
