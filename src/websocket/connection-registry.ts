import { WebSocket } from "ws";
import { Clock } from "../common/clock.interface";
import { Participant } from "../authentication/participant.interface";
import { UserRole } from "../users/user-role";

interface Connection {
    sub: string;
    ws: WebSocket;
    role: UserRole;
    username: string;
    connectedAt: string;
}

// The connections of the authenticated participants, by subject, in the order of their first connection.
export class ConnectionRegistry {
    private readonly connections = new Map<string, Connection>();

    constructor(private readonly clock: Clock) { }

    register(sub: string, ws: WebSocket, participant: Participant): void {
        const connectedAt = this.connections.get(sub)?.connectedAt ?? this.clock.now().toISOString();
        this.connections.set(sub, { sub, ws, role: participant.role, username: participant.username, connectedAt });
    }

    get(sub: string): Connection | undefined {
        return this.connections.get(sub);
    }

    players(): Connection[] {
        return [...this.connections.values()].filter(connection => connection.role === UserRole.PLAYER);
    }

    admin(): Connection | undefined {
        return this.adminEntry()?.[1];
    }

    get size(): number {
        return this.connections.size;
    }

    delete(sub: string): void {
        this.connections.delete(sub);
    }

    removeAdmin(): Connection | undefined {
        const entry = this.adminEntry();
        if (entry === undefined) {
            return undefined;
        }
        this.connections.delete(entry[0]);
        return entry[1];
    }

    private adminEntry(): [string, Connection] | undefined {
        return [...this.connections.entries()].find(([, connection]) => connection.role === UserRole.ADMIN);
    }
}
