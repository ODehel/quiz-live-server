import { MultipartFile } from "@fastify/multipart";
import { FastifyError, FastifyInstance, FastifyRequest } from "fastify";
import { NOT_FOUND, SOUND_ALREADY_EXISTS } from "../common/error-codes";
import { ignoreRequestBody } from "../common/ignore-request-body";
import { acceptOneFile, isFile, Part, Parts, requireMultipart, uploadRefusal } from "../common/multipart-upload";
import { normalizeName } from "../common/normalize-name";
import { NotFoundError } from "../common/not-found-error";
import { useRefusingErrorHandler } from "../common/refusing-error-handler";
import { ErrorBody } from "../common/send-error-body";
import { sendPage } from "../common/send-page";
import { findRefusal, invalidUuidRefusal, Refusal, sendRefusal, validationRefusal } from "../common/send-refusal";
import { InvalidUuidError } from "../common/invalid-uuid-error";
import { SoundAlreadyExistsError } from "./sound-already-exists-error";
import soundFileRoute from "./sound-file-route";
import { SoundRouteConfiguration } from "./sound-route-configuration.interface";
import { ValidationError } from "../common/validation-error";

// From 1 to 100 characters, counted as code points like the names of the themes (US-004), once normalised (US-017/CA-3 and CA-4).
const NAME = /^.{1,100}$/u;
const INVALID_NAME = 'Sound name must be 1 to 100 characters.';

// The refusals of the routes of the jingles, in the bodies of the other routes of the hub; then those of any upload.
const REFUSALS: Refusal[] = [
    validationRefusal(ValidationError),
    invalidUuidRefusal(InvalidUuidError),
    { type: NotFoundError, status: 404, error: NOT_FOUND, message: 'The requested sound was not found.' },
    { type: SoundAlreadyExistsError, status: 409, error: SOUND_ALREADY_EXISTS, message: 'A sound with this name already exists.' }
];

const refusalFor = (error: FastifyError): ErrorBody | undefined => findRefusal(error, REFUSALS) ?? uploadRefusal(error);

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

export default function soundRoute(app: FastifyInstance, options: SoundRouteConfiguration) {
    app.register(adminRoutes, options);
    app.register(soundFileRoute, options);
}

type AdminRouteConfiguration = Pick<SoundRouteConfiguration, "soundService" | "uuidValidator" | "tokenValidator" | "tokenDecoder" | "middleware">;

// The routes of /api/v1/sounds, for the admin only.
async function adminRoutes(app: FastifyInstance, options: AdminRouteConfiguration) {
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
