import { AnswerValue } from "./question-answers";
import { RecordedAnswer } from "./recorded-answer";

// Whether an MCQ answer is the right one, at the correction (undefined: the participant gave none) as at the replay (null: none was saved); nothing is right when the question has no right proposition.
export function isCorrectMcqAnswer(answer: AnswerValue | null | undefined, correctAnswer: AnswerValue | undefined): boolean {
    return answer !== undefined && answer === correctAnswer;
}

// Whether the answer recorded for a SPEED question is the one of its winner.
export function isCorrectSpeedAnswer(answer: RecordedAnswer): boolean {
    return answer.kind === "speed_win";
}
