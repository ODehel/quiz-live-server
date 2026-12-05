import { beforeEach, describe, expect, it, vi } from "vitest";
import { Scheduler } from "../common/scheduler.interface";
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
    let reporter: Pick<WsEventReporter, "tokenExpiringSoon" | "internalError">;
    let scheduled: { callback: () => void, delayMs: number, cancel: () => void }[];
    let scheduler: Scheduler;
    let nowMs: number;

    beforeEach(() => {
        send = vi.fn();
        socket = { send } as unknown as WarningSocket;
        reporter = { tokenExpiringSoon: vi.fn(), internalError: vi.fn() };
        scheduled = [];
        nowMs = NOW_MS;
        scheduler = {
            schedule: vi.fn((callback: () => void, delayMs: number) => {
                const cancel = vi.fn();
                scheduled.push({ callback, delayMs, cancel });
                return { cancel };
            })
        };
    });

    // The timer handed to the scheduler as the index-th call, which the test lets expire.
    function timer(index: number) {
        const found = scheduled[index];
        if (found === undefined) {
            throw new Error(`no timer was scheduled as call ${index}`);
        }
        return found;
    }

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

        expect(scheduled.map(timer => timer.delayMs)).toEqual([3_300_000]);
        expect(send).not.toHaveBeenCalled();
        nowMs += 3_300_000;
        timer(0).callback();

        expect(send).toHaveBeenCalledExactlyOnceWith(WARNING);
    });

    it("US-021/Précisions schedules the timer again, instead of warning, when a timer expires with more than 300 seconds left, and warns when 300 are left", () => {
        start(3600);

        nowMs += 3_299_000;
        timer(0).callback();
        expect(send).not.toHaveBeenCalled();
        expect(scheduled.map(timer => timer.delayMs)).toEqual([3_300_000, 1000]);
        nowMs += 1000;
        timer(1).callback();

        expect(send).toHaveBeenCalledExactlyOnceWith(WARNING);
        expect(scheduled).toHaveLength(2);
    });

    it("US-021/Précisions caps the delay of a timer at the ceiling of setTimeout, 2^31-1 milliseconds, and schedules the rest when it expires", () => {
        const fortyDays = 40 * 24 * 3600;
        start(fortyDays);

        expect(scheduled.map(timer => timer.delayMs)).toEqual([2_147_483_647]);
        nowMs += 2_147_483_647;
        timer(0).callback();

        expect(send).not.toHaveBeenCalled();
        expect(scheduled.map(timer => timer.delayMs)).toEqual([2_147_483_647, fortyDays * 1000 - 300_000 - 2_147_483_647]);
    });
});
