import { isCorrectSpeedAnswer } from "./correct-answer";
import { ParticipantScore } from "./game-pilot-repository.interface";
import { ClosedSpeedQuestion } from "./game-pilot.interface";
import { QuizQuestion } from "./quiz-questions.interface";
import { rankParticipants } from "./ranking";
import { RecordedAnswer } from "./recorded-answer";
import { Buzz } from "./speed-question";
import { TimeLimit } from "./time-limit";

// What a SPEED question gave each participant of the game once judged: only the winner, if any, earns the points of the question (decision #119), and only
// the winner's time is saved, so only it enters the total time; an invalidated buzzer is shown with the time limit, a value that is not saved (decision #149).
// The buzzers are in the order of the buzzes: the invalidated ones as they were invalidated, then the winner.
export function speedResultOf(gameId: string, questionIndex: number, scores: ParticipantScore[], question: QuizQuestion, invalidated: readonly Buzz[], winner: Buzz | undefined): ClosedSpeedQuestion {
    const participants = scores.map(score => {
        const savedTimeMs = winner?.participant_order === score.order ? winner.time_ms : undefined;
        const answer: RecordedAnswer = savedTimeMs === undefined ? { kind: "none" } : { kind: "speed_win" };
        const pointsEarned = savedTimeMs === undefined ? 0 : question.points;
        return { score, correct: isCorrectSpeedAnswer(answer), points_earned: pointsEarned, cumulative_score: score.score + pointsEarned, total_time_ms: score.total_time_ms + (savedTimeMs ?? 0) };
    });
    const buzzerOf = (buzz: Buzz, status: "winner" | "invalidated", timeMs: number) => {
        const participant = participants.find(({ score }) => score.order === buzz.participant_order);
        return participant === undefined ? [] : [{ participant_order: buzz.participant_order, participant_name: buzz.participant_name, status, time_ms: timeMs, points_earned: participant.points_earned, cumulative_score: participant.cumulative_score }];
    };
    const [winnerBuzzer] = winner === undefined ? [] : buzzerOf(winner, "winner", winner.time_ms);
    return {
        game_id: gameId, question_index: questionIndex, correct_answer: question.correct_answer, winner: winnerBuzzer ?? null,
        buzzers: [...invalidated.flatMap(buzz => buzzerOf(buzz, "invalidated", TimeLimit.ofSeconds(question.time_limit).milliseconds)), ...winnerBuzzer === undefined ? [] : [winnerBuzzer]],
        results: participants.map(({ score, correct, points_earned, cumulative_score }) => ({ buzzer_sub: score.buzzer_sub, correct, points_earned, cumulative_score })),
        ranking: rankParticipants(participants.map(({ score, cumulative_score, total_time_ms }) => ({ participant_order: score.order, participant_name: score.name, cumulative_score, total_time_ms })))
    };
}
