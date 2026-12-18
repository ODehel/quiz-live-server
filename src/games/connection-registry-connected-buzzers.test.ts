import { beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "../websocket/connection-registry";
import { buzzerSubOf } from "./buzzer-sub";
import { ConnectionRegistryConnectedBuzzers } from "./connection-registry-connected-buzzers";

let now: Date;
let registry: ConnectionRegistry;
let connectedBuzzers: ConnectionRegistryConnectedBuzzers;

beforeEach(() => {
    now = new Date("2026-11-29T10:00:00Z");
    registry = new ConnectionRegistry({ now: () => now });
    connectedBuzzers = new ConnectionRegistryConnectedBuzzers(registry);
});

function connect(sub: string, username: string, role: UserRole, at: string): void {
    now = new Date(at);
    if (role === UserRole.ADMIN) {
        registry.registerAdmin({} as WebSocket, username);
    } else {
        registry.registerBuzzer(buzzerSubOf(sub), {} as WebSocket, username);
    }
}

describe("US-010/CA-65 - ConnectionRegistryConnectedBuzzers.inConnectionOrder() lists the buzzers connected", () => {
    it("should give the subject and the username of each buzzer, and leave the admin out", () => {
        connect("sub-A", "quiz_buzzer_01", UserRole.PLAYER, "2026-11-29T10:00:00Z");
        connect("sub-admin", "admin", UserRole.ADMIN, "2026-11-29T10:01:00Z");
        connect("sub-B", "quiz_buzzer_02", UserRole.PLAYER, "2026-11-29T10:02:00Z");

        expect(connectedBuzzers.inConnectionOrder()).toEqual([
            { sub: "sub-A", username: "quiz_buzzer_01" },
            { sub: "sub-B", username: "quiz_buzzer_02" }
        ]);
    });
    it("should order the buzzers by connection time, whatever the order in which the registry holds them", () => {
        connect("sub-A", "quiz_buzzer_01", UserRole.PLAYER, "2026-11-29T10:05:00Z");
        connect("sub-B", "quiz_buzzer_02", UserRole.PLAYER, "2026-11-29T10:00:00Z");
        connect("sub-C", "quiz_buzzer_03", UserRole.PLAYER, "2026-11-29T10:02:00Z");

        expect(connectedBuzzers.inConnectionOrder().map(buzzer => buzzer.sub)).toEqual(["sub-B", "sub-C", "sub-A"]);
    });
    it("should keep the place of a buzzer that reconnects without having left (decision #128)", () => {
        connect("sub-A", "quiz_buzzer_01", UserRole.PLAYER, "2026-11-29T10:00:00Z");
        connect("sub-B", "quiz_buzzer_02", UserRole.PLAYER, "2026-11-29T10:05:00Z");
        connect("sub-A", "quiz_buzzer_01", UserRole.PLAYER, "2026-11-29T10:10:00Z");

        expect(connectedBuzzers.inConnectionOrder().map(buzzer => buzzer.sub)).toEqual(["sub-A", "sub-B"]);
    });
    it("should give a new place to a buzzer that left and came back", () => {
        connect("sub-A", "quiz_buzzer_01", UserRole.PLAYER, "2026-11-29T10:00:00Z");
        connect("sub-B", "quiz_buzzer_02", UserRole.PLAYER, "2026-11-29T10:05:00Z");
        registry.deleteBuzzer(buzzerSubOf("sub-A"));
        connect("sub-A", "quiz_buzzer_01", UserRole.PLAYER, "2026-11-29T10:10:00Z");

        expect(connectedBuzzers.inConnectionOrder().map(buzzer => buzzer.sub)).toEqual(["sub-B", "sub-A"]);
    });
});
