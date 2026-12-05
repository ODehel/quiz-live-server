import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { DrivenScheduler } from "../test-support/driven-scheduler";
import { startTokenExpiryWarning } from "./token-expiry-warning";
import { WsEventReporter } from "./ws-event-reporter.interface";

type WarningSocket = Parameters<typeof startTokenExpiryWarning>[0];

const NOW_MS = Date.UTC(2026, 11, 5, 10, 0, 0);
const NOW_SECONDS = NOW_MS / 1000;
const HOLDER = { username: "quiz_buzzer_01", role: "buzzer", ip: "192.168.1.50" };
const WARNING = JSON.stringify({ type: "token_expiring_soon", expires_in: 300 });

describe("Token expiry warning", () => {
    let socket: WarningSocket;
    let send: ReturnType<typeof vi.fn>;
    let close: ReturnType<typeof vi.fn>;
    let readyState: number;
    let reporter: Pick<WsEventReporter, "tokenExpiringSoon" | "internalError">;
    let scheduler: DrivenScheduler;
    let nowMs: number;

    beforeEach(() => {
        send = vi.fn();
        close = vi.fn();
        readyState = WebSocket.OPEN;
        socket = { send, close, get readyState() { return readyState; } } as unknown as WarningSocket;
        reporter = { tokenExpiringSoon: vi.fn(), internalError: vi.fn() };
        nowMs = NOW_MS;
        scheduler = new DrivenScheduler();
    });

    function start(secondsLeft: number) {
        return startTokenExpiryWarning(socket, scheduler, { now: () => new Date(nowMs) }, reporter, { ...HOLDER, expiration: NOW_SECONDS + secondsLeft });
    }

    it("US-021/CA-2 reports the warning that it sent, with the username, the role and the 300 seconds left", () => {
        start(300);

        expect(reporter.tokenExpiringSoon).toHaveBeenCalledExactlyOnceWith({ username: "quiz_buzzer_01", role: "buzzer", expiresIn: 300 });
        expect(send).toHaveBeenCalledExactlyOnceWith(WARNING);
    });

    it("US-021/CA-1 schedules the warning at the expiry minus 300 seconds, sends nothing before it and the warning when the timer expires", () => {
        start(3600);

        expect(scheduler.timers.map(timer => timer.delayMs)).toEqual([3_300_000]);
        expect(send).not.toHaveBeenCalled();
        nowMs += 3_300_000;
        scheduler.timer(0).callback();

        expect(send).toHaveBeenCalledExactlyOnceWith(WARNING);
    });

    it("US-021/Précisions schedules the timer again, instead of warning, when a timer expires with more than 300 seconds left, and warns when 300 are left", () => {
        start(3600);

        nowMs += 3_299_000;
        scheduler.timer(0).callback();
        expect(send).not.toHaveBeenCalled();
        expect(scheduler.timers.map(timer => timer.delayMs)).toEqual([3_300_000, 1000]);
        nowMs += 1000;
        scheduler.timer(1).callback();

        expect(send).toHaveBeenCalledExactlyOnceWith(WARNING);
        expect(scheduler.timers).toHaveLength(2);
    });

    it("US-021/Précisions caps the delay of a timer at the ceiling of setTimeout, 2^31-1 milliseconds, and schedules the rest when it expires", () => {
        const fortyDays = 40 * 24 * 3600;
        start(fortyDays);

        expect(scheduler.timers.map(timer => timer.delayMs)).toEqual([2_147_483_647]);
        nowMs += 2_147_483_647;
        scheduler.timer(0).callback();

        expect(send).not.toHaveBeenCalled();
        expect(scheduler.timers.map(timer => timer.delayMs)).toEqual([2_147_483_647, fortyDays * 1000 - 300_000 - 2_147_483_647]);
    });

    it.each([
        ["still connecting", WebSocket.CONNECTING],
        ["closing", WebSocket.CLOSING],
        ["closed", WebSocket.CLOSED]
    ])("US-021/CA-4 sends and reports nothing right after the authentication when the connection is %s", (_state, state) => {
        readyState = state;

        start(300);

        expect(send).not.toHaveBeenCalled();
        expect(reporter.tokenExpiringSoon).not.toHaveBeenCalled();
        expect(reporter.internalError).not.toHaveBeenCalled();
    });

    it("US-021/CA-4 sends and reports nothing when the timer expires on a connection that is no longer open", () => {
        start(3600);
        readyState = WebSocket.CLOSED;
        nowMs += 3_300_000;

        scheduler.timer(0).callback();

        expect(send).not.toHaveBeenCalled();
        expect(reporter.tokenExpiringSoon).not.toHaveBeenCalled();
        expect(reporter.internalError).not.toHaveBeenCalled();
    });

    it.each([
        ["right after the authentication", 300, 0],
        ["when the timer expires", 3600, 3_300_000]
    ])("US-021/Précisions reports an internal error, without closing the connection and without a log of the warning, when the send throws %s", (_when, secondsLeft, wait) => {
        send.mockImplementation(() => { throw new Error("socket broken"); });
        start(secondsLeft);
        nowMs += wait;
        scheduler.timers.forEach(expiring => expiring.callback());

        expect(reporter.internalError).toHaveBeenCalledExactlyOnceWith("192.168.1.50");
        expect(reporter.tokenExpiringSoon).not.toHaveBeenCalled();
        expect(close).not.toHaveBeenCalled();
    });

    it("US-021/Précisions reports an internal error, without closing the connection, when the log of the warning throws", () => {
        vi.mocked(reporter.tokenExpiringSoon).mockImplementation(() => { throw new Error("logger broken"); });

        start(300);

        expect(send).toHaveBeenCalledExactlyOnceWith(WARNING);
        expect(reporter.internalError).toHaveBeenCalledExactlyOnceWith("192.168.1.50");
        expect(close).not.toHaveBeenCalled();
    });

    it("US-021/CA-4 cancels the timer to come, and no other, when the warning is stopped after a timer scheduled it again", () => {
        const warning = start(3600);
        nowMs += 3_299_000;
        scheduler.timer(0).callback();

        warning.cancel();

        expect(scheduler.timer(1).cancel).toHaveBeenCalledOnce();
        expect(scheduler.timer(0).cancel).not.toHaveBeenCalled();
    });

    it.each([299, 1, 0, -60])("US-021/CA-1 sends the warning at once, without a timer, and says 300 seconds left, when the token has %s seconds left", secondsLeft => {
        start(secondsLeft);

        expect(send).toHaveBeenCalledExactlyOnceWith(WARNING);
        expect(scheduler.timers).toHaveLength(0);
    });

    it("US-021/CA-1 waits one second, and sends nothing yet, when the token has 301 seconds left: the border is on the 300 seconds", () => {
        start(301);

        expect(send).not.toHaveBeenCalled();
        expect(scheduler.timers.map(expiring => expiring.delayMs)).toEqual([1000]);
    });

    it("US-021/CA-4 cancels the timer when the warning is stopped before it expires", () => {
        const warning = start(3600);

        warning.cancel();

        expect(scheduler.timer(0).cancel).toHaveBeenCalledOnce();
    });

    it("US-021/CA-4 stops nothing when the warning is stopped after it was sent", () => {
        const warning = start(300);

        expect(() => warning.cancel()).not.toThrow();
        expect(scheduler.timers).toHaveLength(0);
    });
});
