import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Scheduler } from "../common/scheduler.interface";
import { startHeartbeat } from "./heartbeat";
import { WsEventReporter } from "./ws-event-reporter.interface";

type HeartbeatSocket = Parameters<typeof startHeartbeat>[0];

const PEER = { username: "quiz_buzzer_01", role: "buzzer", ip: "192.168.1.50" };

describe("Heartbeat", () => {
    let socket: HeartbeatSocket & EventEmitter;
    let reporter: Pick<WsEventReporter, "heartbeatTimeout" | "internalError">;
    let scheduled: { callback: () => void, delayMs: number, cancel: () => void }[];
    let scheduler: Scheduler;

    beforeEach(() => {
        socket = Object.assign(new EventEmitter(), { ping: vi.fn(), close: vi.fn(), terminate: vi.fn() }) as unknown as HeartbeatSocket & EventEmitter;
        reporter = { heartbeatTimeout: vi.fn(), internalError: vi.fn() };
        scheduled = [];
        scheduler = {
            schedule: vi.fn((callback: () => void, delayMs: number) => {
                const cancel = vi.fn();
                scheduled.push({ callback, delayMs, cancel });
                return { cancel };
            })
        };
    });

    // The timer handed to the scheduler as the index-th call, which the test lets expire or checks.
    function timer(index: number) {
        const found = scheduled[index];
        if (found === undefined) {
            throw new Error(`no timer was scheduled as call ${index}`);
        }
        return found;
    }

    it("US-015/CA-1 waits 30 seconds before the first ping, and sends none when it starts", () => {
        startHeartbeat(socket, scheduler, reporter, PEER);

        expect(scheduled.map(scheduledTimer => scheduledTimer.delayMs)).toEqual([30_000]);
        expect(socket.ping).not.toHaveBeenCalled();
    });

    it("US-015/CA-4 sends a ping when a tick comes, then waits 30 seconds again", () => {
        startHeartbeat(socket, scheduler, reporter, PEER);

        timer(0).callback();

        expect(socket.ping).toHaveBeenCalledOnce();
        expect(scheduled.map(scheduledTimer => scheduledTimer.delayMs)).toEqual([30_000, 30_000]);
    });

    it("US-015/CA-3 cancels, when it is stopped, the timer of the tick to come and no other", () => {
        const heartbeat = startHeartbeat(socket, scheduler, reporter, PEER);
        timer(0).callback();
        timer(1).callback();

        heartbeat.cancel();

        expect(timer(2).cancel).toHaveBeenCalledOnce();
        expect(timer(0).cancel).not.toHaveBeenCalled();
        expect(timer(1).cancel).not.toHaveBeenCalled();
    });

    it("US-015/CA-7 closes the connection in 1000 and terminates it, instead of a fourth ping, when three pings went unanswered, and ticks no more", () => {
        startHeartbeat(socket, scheduler, reporter, PEER);
        [0, 1, 2].forEach(index => timer(index).callback());
        expect(socket.close).not.toHaveBeenCalled();

        timer(3).callback();

        expect(socket.ping).toHaveBeenCalledTimes(3);
        expect(socket.close).toHaveBeenCalledExactlyOnceWith(1000);
        expect(socket.terminate).toHaveBeenCalledOnce();
        expect(scheduled).toHaveLength(4);
    });

    it("US-015/CA-5 counts the missed pings again from zero when a pong comes: the connection is closed after three more unanswered pings, not before", () => {
        startHeartbeat(socket, scheduler, reporter, PEER);
        [0, 1, 2].forEach(index => timer(index).callback());

        socket.emit("pong");
        [3, 4, 5].forEach(index => timer(index).callback());
        expect(socket.close).not.toHaveBeenCalled();
        expect(socket.ping).toHaveBeenCalledTimes(6);
        timer(6).callback();

        expect(socket.close).toHaveBeenCalledOnce();
        expect(socket.ping).toHaveBeenCalledTimes(6);
    });

    it("US-015/CA-8 reports the timeout, with the username, the role, the IP and three missed pings, before it closes the connection", () => {
        startHeartbeat(socket, scheduler, reporter, PEER);
        [0, 1, 2, 3].forEach(index => timer(index).callback());

        expect(reporter.heartbeatTimeout).toHaveBeenCalledExactlyOnceWith({ ...PEER, missedPings: 3 });
        const reported = vi.mocked(reporter.heartbeatTimeout).mock.invocationCallOrder[0] ?? Infinity;
        expect(reported).toBeLessThan(vi.mocked(socket.close).mock.invocationCallOrder[0] ?? 0);
    });

    it("US-015/CA-8 reports nothing as long as the connection answers", () => {
        startHeartbeat(socket, scheduler, reporter, PEER);
        [0, 1, 2].forEach(index => timer(index).callback());

        expect(reporter.heartbeatTimeout).not.toHaveBeenCalled();
    });

    it("US-015/CA-12 reports an internal error, closes the connection in 1011 and ticks no more when the ping throws, without letting the exception out of the timer", () => {
        vi.mocked(socket.ping).mockImplementation(() => { throw new Error("socket broken"); });
        startHeartbeat(socket, scheduler, reporter, PEER);

        expect(() => timer(0).callback()).not.toThrow();

        expect(reporter.internalError).toHaveBeenCalledExactlyOnceWith(PEER.ip);
        expect(socket.close).toHaveBeenCalledExactlyOnceWith(1011, "Internal server error.");
        expect(scheduled).toHaveLength(1);
    });

    it("US-015/CA-12 reports an internal error and closes the connection in 1011, not in 1000, when the report of the timeout throws", () => {
        vi.mocked(reporter.heartbeatTimeout).mockImplementation(() => { throw new Error("logger broken"); });
        startHeartbeat(socket, scheduler, reporter, PEER);
        [0, 1, 2].forEach(index => timer(index).callback());

        expect(() => timer(3).callback()).not.toThrow();

        expect(reporter.internalError).toHaveBeenCalledExactlyOnceWith(PEER.ip);
        expect(socket.close).toHaveBeenCalledExactlyOnceWith(1011, "Internal server error.");
    });
});
