import { FastifyError, FastifyInstance } from "fastify";
import { TokenDecoder } from "../authentication/token-decoder.interface";
import { TokenValidator } from "../authentication/token-validator.interface";
import { NOT_FOUND } from "../common/error-codes";
import { isClientError } from "../common/is-client-error";
import { MediaFiles } from "../common/media-files.interface";
import { sendErrorBody } from "../common/send-error-body";
import { sendRefusal } from "../common/send-refusal";

// The middleware that protects the files, injected by the composition: it registers its hooks on the app and is not awaited.
export type FileMiddleware = (app: FastifyInstance, options: { tokenValidator: TokenValidator, tokenDecoder: TokenDecoder }) => void;

interface ServedFiles {
    files: MediaFiles;
    tokenValidator: TokenValidator;
    tokenDecoder: TokenDecoder;
    middleware: FileMiddleware;
}

// The files of a directory of the uploads, served under the url given (`/uploads/<directory>/`) behind the middleware given: the composition gives the one that lets any valid token in, admin or buzzer (decisions #199 and #201).
// The type of the content of a file is the one that contentTypeOf gives for its name; a name that it refuses, or without a file, is not found.
export function serveFiles(app: FastifyInstance, url: string, contentTypeOf: (filename: string) => string | undefined, options: ServedFiles) {
    options.middleware(app, options);
    // A file that cannot be read is the standard 500, its cause logged and never sent; the 429 of the rate limit is answered by the handler inherited.
    const inheritedErrorHandler = app.errorHandler;
    app.setErrorHandler<FastifyError>((error, request, reply) => {
        if (isClientError(error)) {
            inheritedErrorHandler.call(app, error, request, reply);
        } else {
            sendRefusal(reply, error, []);
        }
    });
    app.get(`${url}:filename(^.+$)`, async (request, reply) => {
        const { filename } = request.params as { filename: string };
        const contentType = contentTypeOf(filename);
        const content = contentType === undefined ? undefined : await options.files.read(filename);
        if (contentType === undefined || content === undefined) {
            sendErrorBody(reply, { status: 404, error: NOT_FOUND, message: 'The requested resource was not found.' });
            return;
        }
        reply.type(contentType).send(content);
    });
}
