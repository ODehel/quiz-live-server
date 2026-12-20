import { describe, expect, it } from "vitest";
import { participantOrderOf } from "./participant-order";
import { rankParticipants, Standing } from "./ranking";

function standing(order: number, name: string, cumulative_score: number, total_time_ms: number): Standing {
    return { participant_order: participantOrderOf(order), participant_name: name, cumulative_score, total_time_ms };
}

describe("VISION.md Points et classement and decision #136 - rankParticipants(standings) ranks the participants", () => {
    it("should put the higher score first, whatever the time", () => {
        const ranking = rankParticipants([standing(1, "Alice", 10, 1000), standing(2, "Bob", 30, 9000), standing(3, "Charlie", 20, 500)]);

        expect(ranking).toEqual([
            { rank: 1, participant_name: "Bob", cumulative_score: 30, total_time_ms: 9000 },
            { rank: 2, participant_name: "Charlie", cumulative_score: 20, total_time_ms: 500 },
            { rank: 3, participant_name: "Alice", cumulative_score: 10, total_time_ms: 1000 }
        ]);
    });
    it("should put the shorter total time first between two participants of the same score", () => {
        const ranking = rankParticipants([standing(1, "Alice", 20, 8000), standing(2, "Bob", 20, 7000)]);

        expect(ranking.map(({ rank, participant_name }) => [rank, participant_name])).toEqual([[1, "Bob"], [2, "Alice"]]);
    });
    it("should give the same rank to participants of the same score and total time, list them by order, and skip the ranks they take", () => {
        const ranking = rankParticipants([standing(3, "Charlie", 20, 7000), standing(1, "Alice", 20, 7000), standing(2, "Bob", 10, 7000)]);

        expect(ranking.map(({ rank, participant_name }) => [rank, participant_name])).toEqual([[1, "Alice"], [1, "Charlie"], [3, "Bob"]]);
    });
    it("should not tie participants of the same time but another score", () => {
        const ranking = rankParticipants([standing(1, "Alice", 10, 7000), standing(2, "Bob", 20, 7000)]);

        expect(ranking.map(({ rank }) => rank)).toEqual([1, 2]);
    });
    it("should rank nobody for no participant", () => {
        expect(rankParticipants([])).toEqual([]);
    });
});
