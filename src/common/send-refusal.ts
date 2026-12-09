import { FastifyReply } from "fastify";
import { INTERNAL_SERVER_ERROR, INVALID_UUID, VALIDATION_ERROR } from "./error-codes";
import { ErrorBody, sendErrorBody } from "./send-error-body";

export interface Refusal {
    type: abstract new (...args: never[]) => Error;
    status: number;
    error: string;
    message: string | ((error: Error) => string);
}

// The refusals that every resource answers alike, for the error class of its own feature: a field judged invalid, an id that is not a UUID.
export const validationRefusal = (type: Refusal['type']): Refusal => ({ type, status: 400, error: VALIDATION_ERROR, message: error => error.message });
export const invalidUuidRefusal = (type: Refusal['type']): Refusal => ({ type, status: 400, error: INVALID_UUID, message: 'The provided ID is not a valid UUID.' });

// The body of the first refusal that names the type of the error, undefined for an error that is not a refusal.
export function findRefusal(error: unknown, refusals: Refusal[]): ErrorBody | undefined {
    const refusal = refusals.find(candidate => error instanceof candidate.type);
    if (refusal === undefined) {
        return undefined;
    }
    const message = typeof refusal.message === 'string' ? refusal.message : refusal.message(error as Error);
    return { status: refusal.status, error: refusal.error, message };
}

// The answer to a request the service refused, or the standard 500, logged, for an error that is not a refusal.
export function sendRefusal(reply: FastifyReply, error: unknown, refusals: Refusal[]): void {
    const refusal = findRefusal(error, refusals);
    if (refusal !== undefined) {
        sendErrorBody(reply, refusal);
        return;
    }
    reply.log.error(error);
    sendErrorBody(reply, { status: 500, error: INTERNAL_SERVER_ERROR, message: 'An unexpected error occurred. Please try again later.' });
}
