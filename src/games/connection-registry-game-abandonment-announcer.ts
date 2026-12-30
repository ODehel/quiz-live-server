import { ConnectionRegistry } from "../websocket/connection-registry";
import { QuestionTimer } from "../websocket/question-timer";
import { GameAbandonmentAnnouncer } from "./game-abandonment-announcer.interface";
import { GameId } from "./game-id";

export class ConnectionRegistryGameAbandonmentAnnouncer implements GameAbandonmentAnnouncer {
    constructor(private readonly registry: ConnectionRegistry, private readonly questionTimer: QuestionTimer) {
    }

    // The timer of the question is stopped first, so that no timer_tick follows the message.
    announce(gameId: GameId): void {
        this.questionTimer.cancel();
        const message = JSON.stringify({ type: "game_abandoned", game_id: gameId });
        const recipients = [...this.registry.players(), this.registry.admin()];
        recipients.forEach(recipient => recipient !== undefined && this.sendTo(recipient.ws, message));
    }

    // The game is deleted in the database already: a client that cannot be told (decision #190) neither fails the deletion nor keeps the others from the message.
    private sendTo(socket: { send(data: string): void }, message: string): void {
        try {
            socket.send(message);
        } catch {
            // The client misses the message; it is not replayed (decision #299).
        }
    }
}
