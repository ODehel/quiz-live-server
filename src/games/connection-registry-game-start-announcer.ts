import { ConnectionRegistry } from "../websocket/connection-registry";
import { SystemSounds } from "../websocket/system-sounds";
import { GameStartAnnouncement, GameStartAnnouncer } from "./game-start-announcer.interface";

export class ConnectionRegistryGameStartAnnouncer implements GameStartAnnouncer {
    constructor(private readonly registry: ConnectionRegistry, private readonly systemSounds: Pick<SystemSounds, "toBuzzers">) {
    }

    announce(announcement: GameStartAnnouncement): void {
        const message = JSON.stringify({ type: "game_started", ...announcement });
        this.registry.players().forEach(player => this.sendTo(player.ws, message));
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
