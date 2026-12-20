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
