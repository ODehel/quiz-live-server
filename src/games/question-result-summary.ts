import { ClosedSpeedQuestion, CorrectedQuestion, McqResultSummary, SpeedResultSummary } from "./game-pilot.interface";

// The question_result_summary of an MCQ without its type, whether it is sent at the correction or told to an admin that reconnects (US-019 CA-57).
export function mcqResultSummaryOf({ correct_answer, results, ranking }: CorrectedQuestion): McqResultSummary {
    return {
        correct_answer,
        results: results.map(result => ({
            participant_order: result.participant_order, participant_name: result.participant_name, answer: result.answer, time_ms: result.time_ms,
            correct: result.correct, points_earned: result.points_earned, cumulative_score: result.cumulative_score
        })),
        ranking
    };
}

// The question_result_summary of a SPEED question without its type, whether it is sent at the closing or told to an admin that reconnects (US-019 CA-57).
export function speedResultSummaryOf({ winner, buzzers, ranking }: ClosedSpeedQuestion): SpeedResultSummary {
    return {
        winner: winner === null ? null : {
            participant_order: winner.participant_order, participant_name: winner.participant_name, time_ms: winner.time_ms, points_earned: winner.points_earned,
            cumulative_score: winner.cumulative_score
        },
        buzzers, ranking
    };
}
