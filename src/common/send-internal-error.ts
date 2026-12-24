import { FastifyReply } from "fastify";
import { INTERNAL_SERVER_ERROR } from "./error-codes";
import { sendErrorBody } from "./send-error-body";

// The standard 500 (decision #34), with the correlation id of the request to find its journal (US-022 CA-19, error-codes.md).
export function sendInternalError(reply: FastifyReply): void {
    sendErrorBody(reply, { status: 500, error: INTERNAL_SERVER_ERROR, message: 'An unexpected error occurred. Please try again later.', correlation_id: reply.request.id });
}
