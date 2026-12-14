import { AnswerValue } from "./question-answers";

// What is saved as the answer of the winner of a SPEED question: a SPEED question has no letter to give.
export const SPEED_WIN = "SPEED_WIN";

// Whether an MCQ answer is the right one, at the correction (undefined: the participant gave none) as at the replay (null: none was saved); nothing is right when the question has no right proposition.
export function isCorrectMcqAnswer(answer: AnswerValue | null | undefined, correctAnswer: AnswerValue | undefined): boolean {
    return answer !== undefined && answer === correctAnswer;
}

// Whether the answer saved for a SPEED question is the one of its winner.
export function isCorrectSpeedAnswer(answer: string | null): boolean {
    return answer === SPEED_WIN;
}
