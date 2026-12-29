import { ConnectionRegistry } from "../websocket/connection-registry";
import { SystemSounds } from "../websocket/system-sounds";
import { GameStartAnnouncement, GameStartAnnouncer, PlayerSeat } from "./game-start-announcer.interface";

export class ConnectionRegistryGameStartAnnouncer implements GameStartAnnouncer {
    constructor(private readonly registry: ConnectionRegistry, private readonly systemSounds: Pick<SystemSounds, "toBuzzers">) {
    }

    announce(announcement: GameStartAnnouncement, seats: PlayerSeat[]): void {
        this.registry.players().forEach(({ sub, ws }) => {
            const participant_name = seats.find(seat => seat.sub === sub)?.participant_name ?? null;
            this.sendTo(ws, JSON.stringify({ type: "game_started", ...announcement, participant_name }));
        });
        this.systemSounds.toBuzzers("GAME_START");
    }

    // The game is started in the database already: a buzzer that cannot be told (decision #190) neither fails the start nor keeps the others from the message.
    private sendTo(socket: { send(data: string): void }, message: string): void {
        try {
            socket.send(message);
        } catch {
            // The buzzer misses the presentation screen; it is not replayed (decision #183).
        }
    }
}
