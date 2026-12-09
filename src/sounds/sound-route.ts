import { MultipartFile } from "@fastify/multipart";
import { FastifyError, FastifyInstance, FastifyRequest } from "fastify";
import { INVALID_MEDIA_TYPE, INVALID_UUID, NOT_FOUND, SOUND_ALREADY_EXISTS, VALIDATION_ERROR } from "../common/error-codes";
import { ignoreRequestBody } from "../common/ignore-request-body";
import { InvalidMediaTypeError } from "../common/invalid-media-type-error";
import { acceptOneFile, isFile, Part, Parts, requireMultipart, uploadLimitRefusal } from "../common/multipart-upload";
import { normalizeName } from "../common/normalize-name";
import { NotFoundError } from "../common/not-found-error";
import { useRefusingErrorHandler } from "../common/refusing-error-handler";
import { ErrorBody } from "../common/send-error-body";
import { sendPage } from "../common/send-page";
import { sendRefusal } from "../common/send-refusal";
import { InvalidUuidError } from "./invalid-uuid-error";
import { SoundAlreadyExistsError } from "./sound-already-exists-error";
import { SoundRouteConfiguration } from "./sound-route-configuration.interface";
import { ValidationError } from "./validation-error";

// From 1 to 100 characters, counted as code points like the names of the themes (US-004), once normalised (US-017/CA-3 and CA-4).
const NAME = /^.{1,100}$/u;
const INVALID_NAME = 'Sound name must be 1 to 100 characters.';

// The refusals of the routes of the jingles, in the bodies of the other routes of the hub.
const REFUSALS: { type: new () => Error, body: ErrorBody }[] = [
    { type: InvalidUuidError, body: { status: 400, error: INVALID_UUID, message: 'The provided ID is not a valid UUID.' } },
    { type: NotFoundError, body: { status: 404, error: NOT_FOUND, message: 'The requested sound was not found.' } },
    { type: InvalidMediaTypeError, body: { status: 400, error: INVALID_MEDIA_TYPE, message: 'File MIME type is not allowed for the declared media type.' } },
    { type: SoundAlreadyExistsError, body: { status: 409, error: SOUND_ALREADY_EXISTS, message: 'A sound with this name already exists.' } }
];

const refusalFor = (error: FastifyError): ErrorBody | undefined => {
    if (error instanceof ValidationError) return { status: 400, error: VALIDATION_ERROR, message: error.message };
    return REFUSALS.find(({ type }) => error instanceof type)?.body ?? uploadLimitRefusal(error);
};

// A name given twice is invalid; a name absent or sent as a file is missing (US-017/CA-4 and CA-6).
function readName(part: Part | Part[] | undefined): string {
    if (Array.isArray(part)) {
        throw new ValidationError(INVALID_NAME);
    }
    if (part === undefined || part.type === 'file') {
        throw new ValidationError('Sound name is required.');
    }
    const name = normalizeName(String(part.value));
    if (!NAME.test(name)) {
        throw new ValidationError(INVALID_NAME);
    }
    return name;
}

function readFile(part: Part | Part[] | undefined): MultipartFile {
    if (!isFile(part)) {
        throw new ValidationError('Sound file is required.');
    }
    return part;
}

export default async function soundRoute(app: FastifyInstance, options: SoundRouteConfiguration) {
    const { soundService, uuidValidator, tokenValidator, tokenDecoder, middleware } = options;

    await middleware(app, { tokenValidator, tokenDecoder });

    // The id is judged after the token and the role, before the jingle is looked for (US-017/CA-17 and CA-20).
    const readId = (request: FastifyRequest): string => {
        const { id } = request.params as { id: string };
        if (!uuidValidator.validate(id)) {
            throw new InvalidUuidError();
        }
        return id;
    };

    app.register(async (upload) => {
        await acceptOneFile(upload);
        useRefusingErrorHandler(upload, refusalFor);

        upload.post('/api/v1/sounds', { onRequest: requireMultipart }, async (request, reply) => {
            // The name is read before the file: a name that is wrong or missing is named before a missing file (decision #10).
            const body = request.body as Parts;
            const name = readName(body.name);
            const file = readFile(body.file);

            const sound = await soundService.upload(name, { mimeType: file.mimetype, content: await file.toBuffer() });

            reply.status(201).send(sound);
        });
    });

    // The reading and the deletion ignore their body and its content type (decision #82).
    app.register((reading) => {
        ignoreRequestBody(reading);
        useRefusingErrorHandler(reading, refusalFor);

        reading.get('/api/v1/sounds', async (request, reply) => {
            sendPage(request.query as { page?: string, limit?: string }, reply, soundService, (error, failed) => sendRefusal(failed, error, []));
        });

        reading.get('/api/v1/sounds/:id', async (request, reply) => {
            reply.status(200).send(soundService.getById(readId(request)));
        });

        reading.delete('/api/v1/sounds/:id', async (request, reply) => {
            await soundService.remove(readId(request));

            reply.status(204).send();
        });
    });
}
