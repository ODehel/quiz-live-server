import { ConnectionRegistry } from "../websocket/connection-registry";
import { BuzzerUsernames } from "./buzzer-usernames.interface";
import { FinalRankingRow, finalRankingOf } from "./final-ranking";
import { GameCompletionAnnouncer } from "./game-completion-announcer.interface";
import { GameId } from "./game-id";
import { GamePilotRepository } from "./game-pilot-repository.interface";
import { sendOrMiss } from "./send-or-miss";

export class ConnectionRegistryGameCompletionAnnouncer implements GameCompletionAnnouncer {
    constructor(private readonly registry: ConnectionRegistry, private readonly scores: Pick<GamePilotRepository, "participantScores">, private readonly usernames: BuzzerUsernames) {
    }

    // The ranking is the one of the normal end of a game (decision #136), read from the scores saved, each line naming its buzzer; the admin, who asked for the completion, is not told (decision #301).
    // A username that cannot be read leaves the buzzers without the message: the game is completed in the database all the same.
    async announce(gameId: GameId): Promise<void> {
        const ranking = await this.rankingOf(gameId);
        if (ranking !== undefined) {
            const message = JSON.stringify({ type: "game_completed", ranking });
            this.registry.players().forEach(player => sendOrMiss(player.ws, message));
        }
    }

    private async rankingOf(gameId: GameId): Promise<FinalRankingRow[] | undefined> {
        try {
            return await finalRankingOf(this.scores.participantScores(gameId), this.usernames);
        } catch {
            return undefined;
        }
    }
}
