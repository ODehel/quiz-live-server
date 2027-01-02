import { QUESTION_IN_GAME } from "../common/error-codes";
import { ErrorBody } from "../common/send-error-body";

// The answer to an update of a question of the active game, whether it touches its fields or its media.
export const QUESTION_BEING_PLAYED_REFUSAL: ErrorBody = { status: 409, error: QUESTION_IN_GAME, message: 'Cannot update this question: it belongs to the quiz of an active game.' };
