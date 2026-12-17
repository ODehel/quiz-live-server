import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { DrivenScheduler } from "../test-support/driven-scheduler";
import { startTokenExpiry } from "./token-expiry";
import { WsEventReporter } from "./ws-event-reporter.interface";

type ExpiringSocket = Parameters<typeof startTokenExpiry>[0];

const AUTHENTICATED_AT_MS = Date.UTC(2026, 11, 5, 15, 0, 0);
const EXPIRED = JSON.stringify({ type: "token_expired" });

// US-021 CA-5 to CA-9: the expiry of the token of one connection, on a scheduler and a clock that the test drives.
describe("Token expiry", () => {
    let scheduler: DrivenScheduler;
    let clockMs: number;
    let state: number;
    let calls: string[];
    let socket: ExpiringSocket;
    let reporter: Pick<WsEventReporter, "connectionExpired" | "internalError">;

    beforeEach(() => {
        scheduler = new DrivenScheduler();
        clockMs = AUTHENTICATED_AT_MS;
        state = WebSocket.OPEN;
        calls = [];
        socket = {
            send: vi.fn((data: string) => calls.push(`send ${data}`)),
            close: vi.fn((code: number, reason: string) => calls.push(`close ${code} ${reason}`)),
            get readyState() { return state; }
        } as unknown as ExpiringSocket;
        reporter = { connectionExpired: vi.fn(), internalError: vi.fn() };
    });

    function expireIn(secondsLeft: number) {
        const expiration = AUTHENTICATED_AT_MS / 1000 + secondsLeft;
        return startTokenExpiry(socket, scheduler, { now: () => new Date(clockMs) }, reporter, { username: "quiz_buzzer_02", role: "buzzer", ip: "192.168.1.51", expiration });
    }

    it("US-021/CA-5 schedules one timer at the expiry of the token, exp - now, and sends nothing before it", () => {
        expireIn(3600);

        expect(scheduler.timers.map(timer => timer.delayMs)).toEqual([3_600_000]);
        expect(calls).toEqual([]);
    });

    it("US-021/CA-6 and CA-7 sends token_expired when the timer expires, then closes the connection at once in 4002 \"Token expired.\"", () => {
        expireIn(3600);
        clockMs += 3_600_000;

        scheduler.timer(0).callback();

        expect(calls).toEqual([`send ${EXPIRED}`, "close 4002 Token expired."]);
    });

    it("US-021/CA-7 reports the connection that it closed, with the username and the role, once and only when the timer expires", () => {
        expireIn(3600);
        expect(reporter.connectionExpired).not.toHaveBeenCalled();
        clockMs += 3_600_000;

        scheduler.timer(0).callback();

        expect(reporter.connectionExpired).toHaveBeenCalledExactlyOnceWith({ username: "quiz_buzzer_02", role: "buzzer" });
    });

    it.each([
        ["closing", WebSocket.CLOSING],
        ["closed", WebSocket.CLOSED]
    ])("US-021/CA-9 neither sends, closes nor reports anything when the timer expires on a connection that is %s", (_state, closedState) => {
        expireIn(3600);
        state = closedState;
        clockMs += 3_600_000;

        scheduler.timer(0).callback();

        expect(calls).toEqual([]);
        expect(reporter.connectionExpired).not.toHaveBeenCalled();
        expect(reporter.internalError).not.toHaveBeenCalled();
    });

    it("US-021/Précisions schedules the timer again, and closes nothing, when a timer expires while the token is still valid, then closes when it expires", () => {
        expireIn(3600);
        clockMs += 3_599_000;

        scheduler.timer(0).callback();
        expect(calls).toEqual([]);
        expect(scheduler.timers.map(timer => timer.delayMs)).toEqual([3_600_000, 1000]);
        clockMs += 1000;
        scheduler.timer(1).callback();

        expect(calls).toEqual([`send ${EXPIRED}`, "close 4002 Token expired."]);
        expect(scheduler.timers).toHaveLength(2);
    });

    it("US-021/Précisions caps the delay of a timer at the ceiling of setTimeout, 2^31-1 milliseconds, and schedules the rest when it expires", () => {
        const fortyDays = 40 * 24 * 3600;
        expireIn(fortyDays);

        expect(scheduler.timers.map(timer => timer.delayMs)).toEqual([2_147_483_647]);
        clockMs += 2_147_483_647;
        scheduler.timer(0).callback();

        expect(calls).toEqual([]);
        expect(scheduler.timers.map(timer => timer.delayMs)).toEqual([2_147_483_647, fortyDays * 1000 - 2_147_483_647]);
    });

    it.each([0, -60])("US-021/CA-5 to CA-7 sends token_expired and closes the connection at once, without a timer, when the token has %s seconds left", secondsLeft => {
        expireIn(secondsLeft);

        expect(calls).toEqual([`send ${EXPIRED}`, "close 4002 Token expired."]);
        expect(scheduler.timers).toHaveLength(0);
    });

    it("US-021/CA-5 waits one second, and closes nothing yet, when the token has one second left: the border is on the expiry itself", () => {
        expireIn(1);

        expect(calls).toEqual([]);
        expect(scheduler.timers.map(timer => timer.delayMs)).toEqual([1000]);
    });

    it.each([
        ["the send", () => { vi.mocked(socket.send).mockImplementation(() => { throw new Error("socket broken"); }); }],
        ["the log", () => { vi.mocked(reporter.connectionExpired).mockImplementation(() => { throw new Error("logger broken"); }); }]
    ])("US-021/Précisions reports an internal error with the IP, and throws nothing out of the timer, when %s throws", (_what, breakIt) => {
        breakIt();
        expireIn(3600);
        clockMs += 3_600_000;

        expect(() => scheduler.timer(0).callback()).not.toThrow();

        expect(reporter.internalError).toHaveBeenCalledExactlyOnceWith("192.168.1.51");
    });

    it("US-021/CA-7 closes the connection in 4002 \"Token expired.\", reports it, and reports the failure once, when the send of token_expired throws", () => {
        vi.mocked(socket.send).mockImplementation(() => { throw new Error("socket broken"); });
        expireIn(3600);
        clockMs += 3_600_000;

        scheduler.timer(0).callback();

        expect(calls).toEqual(["close 4002 Token expired."]);
        expect(reporter.internalError).toHaveBeenCalledExactlyOnceWith("192.168.1.51");
        expect(reporter.connectionExpired).toHaveBeenCalledExactlyOnceWith({ username: "quiz_buzzer_02", role: "buzzer" });
    });

    it("US-021/CA-9 cancels the timer when the expiry is stopped before it expires", () => {
        const expiry = expireIn(3600);

        expiry.cancel();

        expect(scheduler.timer(0).cancel).toHaveBeenCalledOnce();
    });

    it("US-021/CA-9 cancels the timer to come, and no other, when the expiry is stopped after a timer scheduled it again", () => {
        const expiry = expireIn(3600);
        clockMs += 3_599_000;
        scheduler.timer(0).callback();

        expiry.cancel();

        expect(scheduler.timer(1).cancel).toHaveBeenCalledOnce();
        expect(scheduler.timer(0).cancel).not.toHaveBeenCalled();
    });

    it("US-021/CA-9 stops nothing, and throws nothing, when the expiry is stopped after it closed the connection at once", () => {
        const expiry = expireIn(0);

        expect(() => expiry.cancel()).not.toThrow();
        expect(scheduler.timers).toHaveLength(0);
    });
});
