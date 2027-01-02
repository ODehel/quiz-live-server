import { FastifyError, FastifyInstance } from "fastify";
import { INVALID_JSON } from "./error-codes";
import { isClientError } from "./is-client-error";
import { sendErrorBody } from "./send-error-body";
import { sendInternalError } from "./send-internal-error";

const invalidJsonBodyCodes = ['FST_ERR_CTP_INVALID_JSON_BODY', 'FST_ERR_CTP_EMPTY_JSON_BODY'];

// The handler of a plugin and of all the plugins it registers afterwards: the 400 INVALID_JSON of a body that is not parseable (decision #321), the answer of the handler it inherits for the other client errors (the native 415, the 429), then the 500.
export function useInvalidJsonErrorHandler(plugin: FastifyInstance): void {
    const inheritedErrorHandler = plugin.errorHandler;
    plugin.setErrorHandler<FastifyError>((error, request, reply) => {
        if (error.code !== undefined && invalidJsonBodyCodes.includes(error.code)) {
            sendErrorBody(reply, { status: 400, error: INVALID_JSON, message: 'Request body must be valid JSON.' });
        } else if (isClientError(error)) {
            inheritedErrorHandler.call(plugin, error, request, reply);
        } else {
            request.log.error(error);
            sendInternalError(reply);
        }
    });
}
