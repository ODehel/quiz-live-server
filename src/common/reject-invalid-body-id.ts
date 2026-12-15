import { FastifyReply } from "fastify";
import { ID_MISMATCH, INVALID_UUID } from "./error-codes";
import { sendErrorBody } from "./send-error-body";
import { UuidValidator } from "./uuid-validator.interface";

// The id of the body of an update, when it is there (decision #30): not a well-formed UUID answers INVALID_UUID, a different one ID_MISMATCH.
export function rejectInvalidBodyId(body: object, idFromParams: string, uuidValidator: UuidValidator, reply: FastifyReply): boolean {
    if (!('id' in body)) {
        return false;
    }
    const idFromBody: unknown = body.id;
    if (typeof idFromBody !== 'string' || !uuidValidator.validate(idFromBody)) {
        sendErrorBody(reply, { status: 400, error: INVALID_UUID, message: 'The provided ID is not a valid UUID.' });
        return true;
    }
    if (idFromBody !== idFromParams) {
        sendErrorBody(reply, { status: 400, error: ID_MISMATCH, message: 'The ID in the request body does not match the URL parameter.' });
        return true;
    }
    return false;
}
