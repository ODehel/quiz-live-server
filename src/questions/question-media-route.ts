import { MultipartFile } from "@fastify/multipart";
import { FastifyError, FastifyInstance, FastifyReply, FastifyRequest, HookHandlerDoneFunction } from "fastify";
import { INVALID_MEDIA_TYPE, INVALID_UUID, NOT_FOUND, VALIDATION_ERROR } from "../common/error-codes";
import { ignoreRequestBody } from "../common/ignore-request-body";
import { InvalidMediaTypeError } from "../common/invalid-media-type-error";
import { acceptOneFile, isFile, Part, Parts, requireMultipart, uploadLimitRefusal } from "../common/multipart-upload";
import { NotFoundError } from "../common/not-found-error";
import { useRefusingErrorHandler } from "../common/refusing-error-handler";
import { ErrorBody } from "../common/send-error-body";
import { InvalidUuidError } from "./invalid-uuid-error";
import { isMediaType, MediaType } from "./media-format";
import { MediaNotFoundError } from "./media-not-found-error";
import { QuestionRouteConfiguration } from "./question-route-configuration.interface";
import { ValidationError } from "./validation-error";

// The errors that the plugins of the media answer by themselves, in the same bodies as the other routes of the questions.
const REFUSALS: { type: new () => Error, body: ErrorBody }[] = [
    { type: InvalidUuidError, body: { status: 400, error: INVALID_UUID, message: 'The provided ID is not a valid UUID.' } },
    { type: InvalidMediaTypeError, body: { status: 400, error: INVALID_MEDIA_TYPE, message: 'File MIME type is not allowed for the declared media type.' } },
    { type: NotFoundError, body: { status: 404, error: NOT_FOUND, message: 'The requested question was not found.' } },
    { type: MediaNotFoundError, body: { status: 404, error: NOT_FOUND, message: 'The question has no media of this type.' } }
];

const refusalFor = (error: FastifyError): ErrorBody | undefined => {
    const byType = REFUSALS.find(({ type }) => error instanceof type);
    if (byType !== undefined) return byType.body;
    if (error instanceof ValidationError) return { status: 400, error: VALIDATION_ERROR, message: error.message };
    return uploadLimitRefusal(error);
};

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
        await acceptOneFile(upload);
        useRefusingErrorHandler(upload, refusalFor);

        upload.post('/api/v1/questions/:id/media', { onRequest: [requireMultipart, requireValidId] }, async (request, reply) => {
            // The type is read before the file: a type that is wrong or missing is named before a missing file (decision #10).
            const body = request.body as Parts;
            const type = readType(body.type);
            const file = readFile(body.file);
            const { id } = request.params as { id: string };

            const question = await mediaService.upload(id, type, { mimeType: file.mimetype, content: await file.toBuffer() });

            reply.status(200).send({ id: question.id, image_path: question.image_path, audio_path: question.audio_path, last_updated_at: question.last_updated_at });
        });
    });

    app.register((removal) => {
        ignoreRequestBody(removal);
        useRefusingErrorHandler(removal, refusalFor);

        removal.delete('/api/v1/questions/:id/media/:type', { onRequest: requireValidId }, async (request, reply) => {
            const { id, type } = request.params as { id: string, type: string };

            await mediaService.remove(id, requireMediaType(type));

            reply.status(204).send();
        });
    });
}
