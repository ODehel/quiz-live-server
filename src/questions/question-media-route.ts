import multipart, { MultipartFile } from "@fastify/multipart";
import { errorCodes, FastifyError, FastifyInstance, FastifyReply, FastifyRequest, HookHandlerDoneFunction } from "fastify";
import { FILE_TOO_LARGE, INTERNAL_SERVER_ERROR, INVALID_MEDIA_TYPE, INVALID_UUID, NOT_FOUND, VALIDATION_ERROR } from "../common/error-codes";
import { ignoreRequestBody } from "../common/ignore-request-body";
import { NotFoundError } from "../common/not-found-error";
import { ErrorBody, sendErrorBody } from "../common/send-error-body";
import { InvalidMediaTypeError } from "./invalid-media-type-error";
import { InvalidUuidError } from "./invalid-uuid-error";
import { isMediaType, MediaType } from "./media-format";
import { MediaNotFoundError } from "./media-not-found-error";
import { QuestionRouteConfiguration } from "./question-route-configuration.interface";
import { ValidationError } from "./validation-error";

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const MULTIPART_FORM_DATA = /^multipart\/form-data\s*(;|$)/i;
const BOUNDARY_PARAMETER = /;\s*boundary=[^;\s]/i;

type Part = MultipartFile | { type: 'field', value: unknown };

const isFile = (part: Part | Part[] | undefined): part is MultipartFile => part !== undefined && !Array.isArray(part) && part.type === 'file';

// The errors that the plugins of the media answer by themselves, in the same bodies as the other routes of the questions.
const REFUSALS: { type: new () => Error, body: ErrorBody }[] = [
    { type: InvalidUuidError, body: { status: 400, error: INVALID_UUID, message: 'The provided ID is not a valid UUID.' } },
    { type: InvalidMediaTypeError, body: { status: 400, error: INVALID_MEDIA_TYPE, message: 'File MIME type is not allowed for the declared media type.' } },
    { type: NotFoundError, body: { status: 404, error: NOT_FOUND, message: 'The requested question was not found.' } },
    { type: MediaNotFoundError, body: { status: 404, error: NOT_FOUND, message: 'The question has no media of this type.' } }
];

const CODE_REFUSALS: Record<string, ErrorBody> = {
    FST_REQ_FILE_TOO_LARGE: { status: 413, error: FILE_TOO_LARGE, message: 'File size exceeds the 10MB limit.' },
    FST_FILES_LIMIT: { status: 400, error: VALIDATION_ERROR, message: 'Only one file can be uploaded.' }
};

const refusalFor = (error: FastifyError): ErrorBody | undefined => {
    const byType = REFUSALS.find(({ type }) => error instanceof type);
    if (byType !== undefined) return byType.body;
    if (error instanceof ValidationError) return { status: 400, error: VALIDATION_ERROR, message: error.message };
    return CODE_REFUSALS[error.code];
};

// The native answers of Fastify (decision #198) and the 429 of the rate limit are client errors: the rate limit throws its status as `status`, Fastify as `statusCode`.
const isClientError = (error: FastifyError): boolean => {
    const status = (error as { status?: number }).status ?? error.statusCode;
    return status !== undefined && status >= 400 && status < 500;
};

// The handler of a plugin of the media: its own refusals, then the answer of the handler it inherits for the client errors, then the 500.
function useMediaErrorHandler(plugin: FastifyInstance): void {
    const inheritedErrorHandler = plugin.errorHandler;
    plugin.setErrorHandler<FastifyError>((error, request, reply) => {
        const refusal = refusalFor(error);
        if (refusal !== undefined) {
            sendErrorBody(reply, refusal);
        } else if (isClientError(error)) {
            inheritedErrorHandler.call(plugin, error, request, reply);
        } else {
            reply.log.error(error);
            sendErrorBody(reply, { status: 500, error: INTERNAL_SERVER_ERROR, message: 'An unexpected error occurred. Please try again later.' });
        }
    });
}

function requireMultipart(request: FastifyRequest, _reply: FastifyReply, done: HookHandlerDoneFunction): void {
    const contentType = request.headers['content-type'] ?? '';
    if (!MULTIPART_FORM_DATA.test(contentType) || !BOUNDARY_PARAMETER.test(contentType)) {
        return done(new errorCodes.FST_ERR_CTP_INVALID_MEDIA_TYPE());
    }
    done();
}

function requireMediaType(value: unknown): MediaType {
    if (!isMediaType(value)) {
        throw new ValidationError('Media type must be image or audio.');
    }
    return value;
}

function readType(part: Part | Part[] | undefined): MediaType {
    if (part === undefined || (!Array.isArray(part) && part.type === 'file')) {
        throw new ValidationError('Media type is required.');
    }
    return requireMediaType(Array.isArray(part) ? part : part.value);
}

function readFile(part: Part | Part[] | undefined): MultipartFile {
    if (!isFile(part)) {
        throw new ValidationError('Media file is required.');
    }
    return part;
}

export default function questionMediaRoute(app: FastifyInstance, options: QuestionRouteConfiguration) {
    const { mediaService, uuidValidator } = options;

    function requireValidId(request: FastifyRequest, _reply: FastifyReply, done: HookHandlerDoneFunction): void {
        if (!uuidValidator.validate((request.params as { id: string }).id)) {
            return done(new InvalidUuidError());
        }
        done();
    }

    app.register(async (upload) => {
        await upload.register(multipart, { attachFieldsToBody: true, limits: { fileSize: MAX_FILE_SIZE_BYTES, files: 1 } });
        useMediaErrorHandler(upload);

        upload.post('/api/v1/questions/:id/media', { onRequest: [requireMultipart, requireValidId] }, async (request, reply) => {
            // The type is read before the file: a type that is wrong or missing is named before a missing file (decision #10).
            const body = request.body as Record<string, Part | Part[] | undefined>;
            const type = readType(body.type);
            const file = readFile(body.file);
            const { id } = request.params as { id: string };

            const question = await mediaService.upload(id, type, { mimeType: file.mimetype, content: await file.toBuffer() });

            reply.status(200).send({ id: question.id, image_path: question.image_path, audio_path: question.audio_path, last_updated_at: question.last_updated_at });
        });
    });

    app.register((removal) => {
        ignoreRequestBody(removal);
        useMediaErrorHandler(removal);

        removal.delete('/api/v1/questions/:id/media/:type', { onRequest: requireValidId }, async (request, reply) => {
            const { id, type } = request.params as { id: string, type: string };

            await mediaService.remove(id, requireMediaType(type));

            reply.status(204).send();
        });
    });
}
