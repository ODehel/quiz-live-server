import { AnswerValue } from "../games/question-answers";
import { RecordedAnswer } from "../games/recorded-answer";

export const NO_ANSWER: RecordedAnswer = { kind: "none" };
export const SPEED_WIN: RecordedAnswer = { kind: "speed_win" };

// The answer recorded for a participant who gave that letter.
export function letter(value: AnswerValue): RecordedAnswer {
    return { kind: "letter", letter: value };
}
