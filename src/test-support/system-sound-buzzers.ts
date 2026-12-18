import { vi } from "vitest";
import { WebSocket } from "ws";
import { buzzerSubOf } from "../games/buzzer-sub";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "../websocket/connection-registry";
import { WsEventReporter } from "../websocket/ws-event-reporter.interface";

export type SystemSoundReporter = Pick<WsEventReporter, "systemSoundSent" | "systemSoundNoTargets" | "systemSoundSendFailed" | "systemSoundTargetNotConnected">;

export function newRegistry(): ConnectionRegistry {
    return new ConnectionRegistry({ now: () => new Date("2026-12-06T10:00:00Z") });
}

export function newSystemSoundReporter(): SystemSoundReporter {
    return { systemSoundSent: vi.fn(), systemSoundNoTargets: vi.fn(), systemSoundSendFailed: vi.fn(), systemSoundTargetNotConnected: vi.fn() };
}

// A client of the role registered under the subject (the admin's is not kept), whose socket is the function given: what it was sent is read from the mock that is returned.
export function connectTo(registry: ConnectionRegistry, sub: string, role: UserRole, send = vi.fn()): ReturnType<typeof vi.fn> {
    const ws = { send } as unknown as WebSocket;
    if (role === UserRole.ADMIN) {
        registry.registerAdmin(ws, `user-${sub}`);
    } else {
        registry.registerBuzzer(buzzerSubOf(sub), ws, `user-${sub}`);
    }
    return send;
}
