import { ParticipantScore } from "./game-pilot-repository.interface";
import { ParticipantOrder } from "./participant-order";

export interface Standing {
    participant_order: ParticipantOrder;
    participant_name: string;
    cumulative_score: number;
    total_time_ms: number;
}

export interface RankedParticipant {
    rank: number;
    participant_name: string;
    cumulative_score: number;
    total_time_ms: number;
}

// A is placed strictly before B when it has the higher score, or the same score and the shorter total time.
function isStrictlyBetter(a: Standing, b: Standing): boolean {
    return a.cumulative_score > b.cumulative_score || (a.cumulative_score === b.cumulative_score && a.total_time_ms < b.total_time_ms);
}

// Every participant with its rank, by score (highest first), then total time (shortest first), then order; the rank is 1 plus the number of participants strictly better (decision #136).
export function placeParticipants<T extends Standing>(standings: T[]): { standing: T, rank: number }[] {
    return standings
        .map(standing => ({ standing, rank: 1 + standings.filter(other => isStrictlyBetter(other, standing)).length }))
        .sort((a, b) => a.rank - b.rank || a.standing.participant_order - b.standing.participant_order);
}

// Every participant, placed as placeParticipants does, without its order.
export function rankParticipants(standings: Standing[]): RankedParticipant[] {
    return placeParticipants(standings).map(({ standing, rank }) => ({
        rank, participant_name: standing.participant_name, cumulative_score: standing.cumulative_score, total_time_ms: standing.total_time_ms
    }));
}

// The final ranking of the game from the points and the time of the questions saved (decision #136), whichever way it is told: game_completed or the state of the game.
export function rankingOf(scores: ParticipantScore[]): RankedParticipant[] {
    return rankParticipants(scores.map(standingOf));
}

// A participant of the game as the ranking reads it, with the points and the time of the questions saved.
export function standingOf(score: ParticipantScore): Standing {
    return { participant_order: score.order, participant_name: score.name, cumulative_score: score.score, total_time_ms: score.total_time_ms };
}
