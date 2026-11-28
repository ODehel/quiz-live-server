import { WebSocket } from "ws";
import { Clock } from "../common/clock.interface";
import { Participant } from "../authentication/participant.interface";
import { UserRole } from "../users/user-role";

interface Connection {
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
        this.connections.set(sub, { ws, role: participant.role, username: participant.username, connectedAt: this.clock.now().toISOString() });
    }

    get(sub: string): Connection | undefined {
        return this.connections.get(sub);
    }
}
