import { FastifyReply } from "fastify";
import { INTERNAL_SERVER_ERROR } from "./error-codes";
import { sendErrorBody } from "./send-error-body";

export interface Refusal {
    type: abstract new (...args: never[]) => Error;
    status: number;
    error: string;
    message: string | ((error: Error) => string);
}

// The answer to a request the service refused, or the standard 500, logged, for an error that is not a refusal.
export function sendRefusal(reply: FastifyReply, error: unknown, refusals: Refusal[]): void {
    const refusal = refusals.find(candidate => error instanceof candidate.type);
    if (refusal !== undefined) {
        const message = typeof refusal.message === 'string' ? refusal.message : refusal.message(error as Error);
        sendErrorBody(reply, { status: refusal.status, error: refusal.error, message });
        return;
    }
    reply.log.error(error);
    sendErrorBody(reply, { status: 500, error: INTERNAL_SERVER_ERROR, message: 'An unexpected error occurred. Please try again later.' });
}
