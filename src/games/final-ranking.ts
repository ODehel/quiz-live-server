import { BuzzerUsernames } from "./buzzer-usernames.interface";
import { BuzzerSub } from "./buzzer-sub";
import { ParticipantScore } from "./game-pilot-repository.interface";
import { placeParticipants, RankedParticipant, standingOf } from "./ranking";

// A line of the final ranking: the place of a participant with the username of its buzzer, null when it has none.
export interface FinalRankingRow extends RankedParticipant {
    buzzer_username: string | null;
}

// The username of the buzzer assigned to a participant, null when it has none.
export async function usernameOfBuzzer(sub: BuzzerSub | null, usernames: BuzzerUsernames): Promise<string | null> {
    return sub === null ? null : usernames.usernameOf(sub);
}

// The final ranking of the game as game_completed tells it (decision #136 for the places), each line naming the buzzer its participant was assigned to at the start;
// rejects when the username of a buzzer cannot be read.
export async function finalRankingOf(scores: ParticipantScore[], usernames: BuzzerUsernames): Promise<FinalRankingRow[]> {
    const placed = placeParticipants(scores.map(score => ({ ...standingOf(score), buzzer_sub: score.buzzer_sub })));
    return Promise.all(placed.map(async ({ standing, rank }) => ({
        rank, participant_name: standing.participant_name, cumulative_score: standing.cumulative_score, total_time_ms: standing.total_time_ms,
        buzzer_username: await usernameOfBuzzer(standing.buzzer_sub, usernames)
    })));
}
