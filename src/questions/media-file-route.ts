import { FastifyInstance } from "fastify";
import { extname } from "node:path";
import { readerAuthenticationMiddleware } from "../authentication/authentication-middleware";
import { NOT_FOUND } from "../common/error-codes";
import { sendErrorBody } from "../common/send-error-body";
import { MEDIA_FORMATS } from "./media-format";
import { QuestionRouteConfiguration } from "./question-route-configuration.interface";

// The name of a file that an upload writes (US-016/CA-5): the UUID of the question, its type and the extension of a format; nothing else is served (CA-37).
const MEDIA_FILE_NAME = /^(.+)-(image|audio)\.(jpg|wav)$/;

// The type of a file of the media is the one of its format, read from its extension (decision #199).
function contentTypeOf(filename: string): string | undefined {
    return Object.values(MEDIA_FORMATS).find(format => `.${format.extension}` === extname(filename))?.mimeType;
}

export default function mediaFileRoute(app: FastifyInstance, options: Pick<QuestionRouteConfiguration, "mediaFiles" | "uuidValidator" | "tokenValidator" | "tokenDecoder">) {
    readerAuthenticationMiddleware(app, options);
    const isMediaFileName = (filename: string): boolean => {
        const questionId = MEDIA_FILE_NAME.exec(filename)?.[1];
        return questionId !== undefined && options.uuidValidator.validate(questionId);
    };
    app.get('/uploads/questions/:filename', async (request, reply) => {
        const { filename } = request.params as { filename: string };
        const content = isMediaFileName(filename) ? await options.mediaFiles.read(filename) : undefined;
        if (content === undefined) {
            sendErrorBody(reply, { status: 404, error: NOT_FOUND, message: 'The requested resource was not found.' });
            return;
        }
        reply.type(contentTypeOf(filename) ?? '').send(content);
    });
}
