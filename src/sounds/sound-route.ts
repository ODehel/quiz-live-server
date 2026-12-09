import { MultipartFile } from "@fastify/multipart";
import { FastifyError, FastifyInstance } from "fastify";
import { INVALID_MEDIA_TYPE, SOUND_ALREADY_EXISTS, VALIDATION_ERROR } from "../common/error-codes";
import { InvalidMediaTypeError } from "../common/invalid-media-type-error";
import { acceptOneFile, isFile, Part, Parts, requireMultipart, uploadLimitRefusal } from "../common/multipart-upload";
import { normalizeName } from "../common/normalize-name";
import { useRefusingErrorHandler } from "../common/refusing-error-handler";
import { ErrorBody } from "../common/send-error-body";
import { SoundAlreadyExistsError } from "./sound-already-exists-error";
import { SoundRouteConfiguration } from "./sound-route-configuration.interface";
import { ValidationError } from "./validation-error";

// From 1 to 100 characters, counted as code points like the names of the themes (US-004), once normalised (US-017/CA-3 and CA-4).
const NAME = /^.{1,100}$/u;
const INVALID_NAME = 'Sound name must be 1 to 100 characters.';

// The refusals of the routes of the jingles, in the bodies of the other routes of the hub.
const REFUSALS: { type: new () => Error, body: ErrorBody }[] = [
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
    const { soundService, tokenValidator, tokenDecoder, middleware } = options;

    await middleware(app, { tokenValidator, tokenDecoder });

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
}
