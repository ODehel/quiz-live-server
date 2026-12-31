import { ConnectionRegistry } from "../websocket/connection-registry";
import { GameCompletionAnnouncer } from "./game-completion-announcer.interface";
import { GameId } from "./game-id";
import { GamePilotRepository } from "./game-pilot-repository.interface";
import { rankingOf } from "./ranking";

export class ConnectionRegistryGameCompletionAnnouncer implements GameCompletionAnnouncer {
    constructor(private readonly registry: ConnectionRegistry, private readonly scores: Pick<GamePilotRepository, "participantScores">) {
    }

    // The ranking is the one of the normal end of a game (decision #136), read from the scores saved; the admin, who asked for the completion, is not told (decision #301).
    announce(gameId: GameId): void {
        const message = JSON.stringify({ type: "game_completed", ranking: rankingOf(this.scores.participantScores(gameId)) });
        this.registry.players().forEach(player => this.sendTo(player.ws, message));
    }

    // The game is completed in the database already: a buzzer that cannot be told (decision #190) neither fails the completion nor keeps the others from the message.
    private sendTo(socket: { send(data: string): void }, message: string): void {
        try {
            socket.send(message);
        } catch {
            // The buzzer misses the message; it gets it again when it authenticates (US-019 CA-54).
        }
    }
}
