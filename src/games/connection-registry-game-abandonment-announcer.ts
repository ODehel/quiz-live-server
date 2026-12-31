import { ConnectionRegistry } from "../websocket/connection-registry";
import { QuestionTimer } from "../websocket/question-timer";
import { GameAbandonmentAnnouncer } from "./game-abandonment-announcer.interface";
import { GameId } from "./game-id";
import { sendOrMiss } from "./send-or-miss";

export class ConnectionRegistryGameAbandonmentAnnouncer implements GameAbandonmentAnnouncer {
    constructor(private readonly registry: ConnectionRegistry, private readonly questionTimer: QuestionTimer) {
    }

    // The timer of the question is stopped first, so that no timer_tick follows the message.
    announce(gameId: GameId): void {
        this.questionTimer.cancel();
        const message = JSON.stringify({ type: "game_abandoned", game_id: gameId });
        const recipients = [...this.registry.players(), this.registry.admin()];
        recipients.forEach(recipient => recipient !== undefined && sendOrMiss(recipient.ws, message));
    }
}
