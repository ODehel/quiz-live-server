import { AnswerValue } from "./question-answers";

// What is recorded for a participant on a question: the letter it gave to an MCQ, the win of a SPEED question, or no answer.
export type RecordedAnswer =
    | { kind: "letter", letter: AnswerValue }
    | { kind: "speed_win" }
    | { kind: "none" };

// What is recorded for the answer given to an MCQ, null when the participant gave none.
export function recordedAnswerOf(given: AnswerValue | null): RecordedAnswer {
    return given === null ? { kind: "none" } : { kind: "letter", letter: given };
}

// The letter recorded, null when there is none: the participant gave no answer, or won a SPEED question, which has no letter to give.
export function letterOf(answer: RecordedAnswer): AnswerValue | null {
    return answer.kind === "letter" ? answer.letter : null;
}
