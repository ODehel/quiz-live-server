import { QUESTION_IN_GAME } from "../common/error-codes";

export class QuestionInGameError extends Error {
    constructor() {
        super(QUESTION_IN_GAME);
    }
}
