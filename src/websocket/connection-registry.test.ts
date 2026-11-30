import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { Clock } from "../common/clock.interface";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "./connection-registry";

describe("ConnectionRegistry", () => {
    let now: Date;
    let registry: ConnectionRegistry;

    beforeEach(() => {
        now = new Date("2026-11-29T10:00:00Z");
        const clock: Clock = { now: () => now };
        registry = new ConnectionRegistry(clock);
    });

    it("records the connection time of a participant as an ISO 8601 UTC string", () => {
        const ws = fakeSocket();

        registry.register("sub-A", ws, { id: "id-A", username: "quiz_buzzer_01", role: UserRole.PLAYER });

        expect(registry.get("sub-A")).toEqual({ sub: "sub-A", ws, role: UserRole.PLAYER, username: "quiz_buzzer_01", connectedAt: "2026-11-29T10:00:00.000Z" });
    });

    it("keeps the first connection time and replaces the socket when a participant registers again", () => {
        const firstSocket = fakeSocket();
        const secondSocket = fakeSocket();
        registry.register("sub-A", firstSocket, { id: "id-A", username: "quiz_buzzer_01", role: UserRole.PLAYER });
        now = new Date("2026-11-29T10:05:00Z");

        registry.register("sub-A", secondSocket, { id: "id-A", username: "quiz_buzzer_01", role: UserRole.PLAYER });

        expect(registry.get("sub-A")).toEqual({ sub: "sub-A", ws: secondSocket, role: UserRole.PLAYER, username: "quiz_buzzer_01", connectedAt: "2026-11-29T10:00:00.000Z" });
    });

    it("lists the players only, in the order of their first connection", () => {
        registry.register("sub-A", fakeSocket(), { id: "id-A", username: "quiz_buzzer_01", role: UserRole.PLAYER });
        registry.register("sub-admin", fakeSocket(), { id: "id-admin", username: "admin", role: UserRole.ADMIN });
        registry.register("sub-B", fakeSocket(), { id: "id-B", username: "quiz_buzzer_02", role: UserRole.PLAYER });
        registry.register("sub-A", fakeSocket(), { id: "id-A", username: "quiz_buzzer_01", role: UserRole.PLAYER });

        expect(registry.players().map(player => player.username)).toEqual(["quiz_buzzer_01", "quiz_buzzer_02"]);
    });

    it("gives the admin connection, and nothing when no admin is connected", () => {
        const adminSocket = fakeSocket();
        registry.register("sub-A", fakeSocket(), { id: "id-A", username: "quiz_buzzer_01", role: UserRole.PLAYER });
        expect(registry.admin()).toBeUndefined();

        registry.register("sub-admin", adminSocket, { id: "id-admin", username: "admin", role: UserRole.ADMIN });

        expect(registry.admin()?.ws).toBe(adminSocket);
    });

    it("lists a participant that registers again once", () => {
        registry.register("sub-A", fakeSocket(), { id: "id-A", username: "quiz_buzzer_01", role: UserRole.PLAYER });
        registry.register("sub-admin", fakeSocket(), { id: "id-admin", username: "admin", role: UserRole.ADMIN });
        registry.register("sub-A", fakeSocket(), { id: "id-A", username: "quiz_buzzer_01", role: UserRole.PLAYER });

        expect(registry.players().map(connection => connection.sub)).toEqual(["sub-A"]);
        expect(registry.admin()?.sub).toBe("sub-admin");
    });

    it("forgets a connection that is deleted", () => {
        registry.register("sub-A", fakeSocket(), { id: "id-A", username: "quiz_buzzer_01", role: UserRole.PLAYER });
        registry.register("sub-B", fakeSocket(), { id: "id-B", username: "quiz_buzzer_02", role: UserRole.PLAYER });

        registry.delete("sub-A");

        expect(registry.get("sub-A")).toBeUndefined();
        expect(registry.get("sub-B")?.username).toBe("quiz_buzzer_02");
    });

    it("takes the admin connection out of the registry and gives it back", () => {
        const adminSocket = fakeSocket();
        registry.register("sub-A", fakeSocket(), { id: "id-A", username: "quiz_buzzer_01", role: UserRole.PLAYER });
        registry.register("sub-admin", adminSocket, { id: "id-admin", username: "admin", role: UserRole.ADMIN });

        const taken = registry.removeAdmin();

        expect(taken?.ws).toBe(adminSocket);
        expect(registry.get("sub-admin")).toBeUndefined();
        expect(registry.players()).toHaveLength(1);
    });

    it("takes nothing out of the registry when no admin is connected", () => {
        registry.register("sub-A", fakeSocket(), { id: "id-A", username: "quiz_buzzer_01", role: UserRole.PLAYER });

        expect(registry.removeAdmin()).toBeUndefined();
        expect(registry.players()).toHaveLength(1);
    });
});

function fakeSocket(): WebSocket {
    return { close: vi.fn() } as unknown as WebSocket;
}
