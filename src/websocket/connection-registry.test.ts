import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { Clock } from "../common/clock.interface";
import { BuzzerSub, buzzerSubOf } from "../games/buzzer-sub";
import { ConnectionRegistry } from "./connection-registry";

const subA = buzzerSubOf("sub-A");
const subB = buzzerSubOf("sub-B");

describe("ConnectionRegistry", () => {
    let now: Date;
    let registry: ConnectionRegistry;

    beforeEach(() => {
        now = new Date("2026-11-29T10:00:00Z");
        const clock: Clock = { now: () => now };
        registry = new ConnectionRegistry(clock);
    });

    it("records the connection time of a buzzer as an ISO 8601 UTC string", () => {
        const ws = fakeSocket();

        registry.registerBuzzer(subA, ws, "quiz_buzzer_01");

        expect(registry.buzzer(subA)).toEqual({ ws, username: "quiz_buzzer_01", connectedAt: "2026-11-29T10:00:00.000Z" });
    });

    it("keeps the first connection time and replaces the socket when a buzzer registers again", () => {
        const firstSocket = fakeSocket();
        const secondSocket = fakeSocket();
        registry.registerBuzzer(subA, firstSocket, "quiz_buzzer_01");
        now = new Date("2026-11-29T10:05:00Z");

        registry.registerBuzzer(subA, secondSocket, "quiz_buzzer_01");

        expect(registry.buzzer(subA)).toEqual({ ws: secondSocket, username: "quiz_buzzer_01", connectedAt: "2026-11-29T10:00:00.000Z" });
    });

    it("lists the buzzers only, with their subjects, in the order of their first connection", () => {
        registry.registerBuzzer(subA, fakeSocket(), "quiz_buzzer_01");
        registry.registerAdmin(fakeSocket(), "admin");
        registry.registerBuzzer(subB, fakeSocket(), "quiz_buzzer_02");
        registry.registerBuzzer(subA, fakeSocket(), "quiz_buzzer_01");

        const subs: BuzzerSub[] = registry.players().map(player => player.sub);

        expect(subs).toEqual(["sub-A", "sub-B"]);
        expect(registry.players().map(player => player.username)).toEqual(["quiz_buzzer_01", "quiz_buzzer_02"]);
    });

    it("keeps a plain string from being the subject of a buzzer (checked by tsc --noEmit)", () => {
        // @ts-expect-error a plain string is not a BuzzerSub: the subject of a buzzer is made by buzzerSubOf when it registers.
        registry.registerBuzzer("sub-A", fakeSocket(), "quiz_buzzer_01");

        expect(registry.players()).toHaveLength(1);
    });

    it("gives the admin connection, and nothing when no admin is connected", () => {
        const adminSocket = fakeSocket();
        registry.registerBuzzer(subA, fakeSocket(), "quiz_buzzer_01");
        expect(registry.admin()).toBeUndefined();

        registry.registerAdmin(adminSocket, "admin");

        expect(registry.admin()?.ws).toBe(adminSocket);
    });

    it("keeps one admin connection: the one registered last", () => {
        const secondAdminSocket = fakeSocket();
        registry.registerAdmin(fakeSocket(), "admin");

        registry.registerAdmin(secondAdminSocket, "admin");

        expect(registry.admin()?.ws).toBe(secondAdminSocket);
        expect(registry.players()).toEqual([]);
    });

    it("forgets a buzzer that is deleted", () => {
        registry.registerBuzzer(subA, fakeSocket(), "quiz_buzzer_01");
        registry.registerBuzzer(subB, fakeSocket(), "quiz_buzzer_02");

        registry.deleteBuzzer(subA);

        expect(registry.buzzer(subA)).toBeUndefined();
        expect(registry.buzzer(subB)?.username).toBe("quiz_buzzer_02");
    });

    it.each([
        ["none is given", undefined, ["sub-A", "sub-B"]],
        ["a subject is given", [subA], ["sub-B"]],
        ["every subject is given", [subA, subB], []]
    ])("lists every buzzer connected but the ones whose subjects are given, when %s", (_situation, exceptSubs, expected) => {
        registry.registerBuzzer(subA, fakeSocket(), "quiz_buzzer_01");
        registry.registerBuzzer(subB, fakeSocket(), "quiz_buzzer_02");

        expect(registry.playersExcept(exceptSubs).map(player => player.sub)).toEqual(expected);
    });

    it.each([
        ["it is connected", subB, ["quiz_buzzer_02"]],
        ["it is not connected", buzzerSubOf("sub-C"), []],
        ["no subject is given", null, []]
    ])("lists the buzzer of a subject alone, or none, when %s", (_situation, sub, expected) => {
        registry.registerBuzzer(subA, fakeSocket(), "quiz_buzzer_01");
        registry.registerBuzzer(subB, fakeSocket(), "quiz_buzzer_02");

        expect(registry.playersOf(sub).map(player => player.username)).toEqual(expected);
    });

    it("takes the admin connection out of the registry and gives it back", () => {
        const adminSocket = fakeSocket();
        registry.registerBuzzer(subA, fakeSocket(), "quiz_buzzer_01");
        registry.registerAdmin(adminSocket, "admin");

        const taken = registry.removeAdmin();

        expect(taken?.ws).toBe(adminSocket);
        expect(registry.admin()).toBeUndefined();
        expect(registry.players()).toHaveLength(1);
    });

    it("takes nothing out of the registry when no admin is connected", () => {
        registry.registerBuzzer(subA, fakeSocket(), "quiz_buzzer_01");

        expect(registry.removeAdmin()).toBeUndefined();
        expect(registry.players()).toHaveLength(1);
    });
});

function fakeSocket(): WebSocket {
    return { close: vi.fn() } as unknown as WebSocket;
}
