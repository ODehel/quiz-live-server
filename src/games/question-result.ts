import { AnswerValue } from "./question-answers";

// What a participant got for the question closed, as its buzzer is told.
interface Credit {
    correct: boolean;
    points_earned: number;
    cumulative_score: number;
}

// The question_result of an MCQ (US-011 CA-25): the letter of the right proposition, null when none is, and the answer of the player, null when it gave none.
export interface McqQuestionResult extends Credit {
    type: "question_result";
    correct_answer: AnswerValue | null;
    player_answer: AnswerValue | null;
}

// The question_result of a SPEED question (US-012 CA-31): the correct answer as the question stores it, and no answer of the player.
export interface SpeedQuestionResult extends Credit {
    type: "question_result";
    correct_answer: string;
}

// The question_result of an MCQ, whether it is sent at the correction or replayed to a buzzer that reconnects (US-019 CA-35).
export function mcqQuestionResultOf(correctAnswer: AnswerValue | null, { answer, correct, points_earned, cumulative_score }: Credit & { answer: AnswerValue | null }): McqQuestionResult {
    return { type: "question_result", correct_answer: correctAnswer, player_answer: answer, correct, points_earned, cumulative_score };
}

// The question_result of a SPEED question, whether it is sent at the closing or replayed to a buzzer that reconnects (US-019 CA-35).
export function speedQuestionResultOf(correctAnswer: string, { correct, points_earned, cumulative_score }: Credit): SpeedQuestionResult {
    return { type: "question_result", correct_answer: correctAnswer, correct, points_earned, cumulative_score };
}
