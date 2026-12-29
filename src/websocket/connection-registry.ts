import { WebSocket } from "ws";
import { Clock } from "../common/clock.interface";
import { BuzzerSub } from "../games/buzzer-sub";

interface Connection {
    ws: WebSocket;
    username: string;
    // Stops the timers of the connection; called when a newer connection replaces it, before the peer has answered the closing.
    release?: () => void;
}

// A buzzer is known by the time of its first connection too, which orders the participants of a game.
interface BuzzerConnection extends Connection {
    connectedAt: string;
}

// A buzzer as the registry lists it: its connection and its subject.
interface BuzzerEntry extends BuzzerConnection {
    sub: BuzzerSub;
}

// The connections of the authenticated participants: the buzzers by subject, in the order of their first connection, and the single admin apart.
export class ConnectionRegistry {
    private readonly buzzers = new Map<BuzzerSub, BuzzerConnection>();
    private adminConnection: Connection | undefined;

    constructor(private readonly clock: Clock) { }

    // A buzzer that registers again keeps its first connection time, and its place in the order.
    registerBuzzer(sub: BuzzerSub, ws: WebSocket, username: string, release?: () => void): void {
        const connectedAt = this.buzzers.get(sub)?.connectedAt ?? this.clock.now().toISOString();
        this.buzzers.set(sub, { ws, username, connectedAt, release });
    }

    // The admin takes the place of the admin registered before, if any.
    registerAdmin(ws: WebSocket, username: string, release?: () => void): void {
        this.adminConnection = { ws, username, release };
    }

    buzzer(sub: BuzzerSub): BuzzerConnection | undefined {
        return this.buzzers.get(sub);
    }

    players(): BuzzerEntry[] {
        return [...this.buzzers].map(([sub, connection]) => ({ sub, ...connection }));
    }

    // Every buzzer connected, but the ones whose subjects are given.
    playersExcept(exceptSubs?: BuzzerSub[]): BuzzerEntry[] {
        return this.players().filter(player => !exceptSubs?.includes(player.sub));
    }

    // The buzzer with that subject, listed alone; none when it is not connected or when no subject is given.
    playersOf(sub: BuzzerSub | null): BuzzerEntry[] {
        return this.players().filter(player => player.sub === sub);
    }

    admin(): Connection | undefined {
        return this.adminConnection;
    }

    deleteBuzzer(sub: BuzzerSub): void {
        this.buzzers.delete(sub);
    }

    removeAdmin(): Connection | undefined {
        const admin = this.adminConnection;
        this.adminConnection = undefined;
        return admin;
    }
}
