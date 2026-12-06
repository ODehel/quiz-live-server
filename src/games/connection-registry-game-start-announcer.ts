import { ConnectionRegistry } from "../websocket/connection-registry";
import { GameStartAnnouncement, GameStartAnnouncer } from "./game-start-announcer.interface";

export class ConnectionRegistryGameStartAnnouncer implements GameStartAnnouncer {
    constructor(private readonly registry: ConnectionRegistry) {
    }

    announce(announcement: GameStartAnnouncement): void {
        const message = JSON.stringify({ type: "game_started", ...announcement });
        this.registry.players().forEach(player => player.ws.send(message));
    }
}
