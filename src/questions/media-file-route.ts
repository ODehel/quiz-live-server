import { FastifyError, FastifyInstance } from "fastify";
import { readerAuthenticationMiddleware } from "../authentication/authentication-middleware";
import { NOT_FOUND } from "../common/error-codes";
import { isClientError } from "../common/is-client-error";
import { sendErrorBody } from "../common/send-error-body";
import { sendRefusal } from "../common/send-refusal";
import { MEDIA_FORMATS } from "./media-format";
import { QuestionRouteConfiguration } from "./question-route-configuration.interface";

type MediaFileRouteConfiguration = Pick<QuestionRouteConfiguration, "mediaFiles" | "uuidValidator" | "tokenValidator" | "tokenDecoder">;

// The name of a file that an upload writes (US-016/CA-5): the UUID of the question, a type and the extension of a format; nothing else is served (CA-37).
const MEDIA_FILE_NAME = /^(?<questionId>.+)-(?:image|audio)\.(?<extension>jpg|wav)$/;

// The two groups that the pattern always captures when it accepts a name.
type MediaFileName = { questionId: string; extension: string };

// The type of the content of a file is the one of the format of its extension (decision #199).
const CONTENT_TYPES = new Map(Object.values(MEDIA_FORMATS).map(format => [format.extension, format.mimeType]));

// The media files are read with any valid token, admin or buzzer (decision #199); a name out of the pattern or without a file is not found.
export default function mediaFileRoute(app: FastifyInstance, options: MediaFileRouteConfiguration) {
    readerAuthenticationMiddleware(app, options);
    // A file that cannot be read is the standard 500, its cause logged and never sent; the 429 of the rate limit is answered by the handler inherited.
    const inheritedErrorHandler = app.errorHandler;
    app.setErrorHandler<FastifyError>((error, request, reply) => {
        if (isClientError(error)) {
            inheritedErrorHandler.call(app, error, request, reply);
        } else {
            sendRefusal(reply, error, []);
        }
    });
    // The type of the content of the file, undefined when its name is not the one of a file of the uploads.
    const contentTypeOf = (filename: string): string | undefined => {
        const name = MEDIA_FILE_NAME.exec(filename)?.groups as MediaFileName | undefined;
        return name !== undefined && options.uuidValidator.validate(name.questionId) ? CONTENT_TYPES.get(name.extension) : undefined;
    };
    app.get('/uploads/questions/:filename(^.+$)', async (request, reply) => {
        const { filename } = request.params as { filename: string };
        const contentType = contentTypeOf(filename);
        const content = contentType === undefined ? undefined : await options.mediaFiles.read(filename);
        if (contentType === undefined || content === undefined) {
            sendErrorBody(reply, { status: 404, error: NOT_FOUND, message: 'The requested resource was not found.' });
            return;
        }
        reply.type(contentType).send(content);
    });
}
