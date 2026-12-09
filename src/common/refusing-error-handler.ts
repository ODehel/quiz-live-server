import { FastifyError, FastifyInstance } from "fastify";
import { isClientError } from "./is-client-error";
import { ErrorBody, sendErrorBody } from "./send-error-body";
import { sendRefusal } from "./send-refusal";

// The handler of a plugin: the refusals it names, then the answer of the handler it inherits for the client errors (the native 415, the 429), then the 500.
export function useRefusingErrorHandler(plugin: FastifyInstance, refusalFor: (error: FastifyError) => ErrorBody | undefined): void {
    const inheritedErrorHandler = plugin.errorHandler;
    plugin.setErrorHandler<FastifyError>((error, request, reply) => {
        const refusal = refusalFor(error);
        if (refusal !== undefined) {
            sendErrorBody(reply, refusal);
        } else if (isClientError(error)) {
            inheritedErrorHandler.call(plugin, error, request, reply);
        } else {
            sendRefusal(reply, error, []);
        }
    });
}
