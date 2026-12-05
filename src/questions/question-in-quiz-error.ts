import { QUESTION_IN_QUIZ } from "../common/error-codes";

export class QuestionInQuizError extends Error {
    constructor() {
        super(QUESTION_IN_QUIZ);
    }
}
