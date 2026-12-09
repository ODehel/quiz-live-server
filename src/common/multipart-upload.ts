import multipart, { MultipartFile } from "@fastify/multipart";
import { errorCodes, FastifyError, FastifyInstance, FastifyReply, FastifyRequest, HookHandlerDoneFunction } from "fastify";
import { FILE_TOO_LARGE, INVALID_MEDIA_TYPE, VALIDATION_ERROR } from "./error-codes";
import { InvalidMediaTypeError } from "./invalid-media-type-error";
import { ErrorBody } from "./send-error-body";

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const MULTIPART_FORM_DATA = /^multipart\/form-data\s*(;|$)/i;
const BOUNDARY_PARAMETER = /;\s*boundary=[^;\s]/i;

export type Part = MultipartFile | { type: 'field', value: unknown };

// The parts of a multipart body by their names: a name given more than once holds an array (decision #198).
export type Parts = Record<string, Part | Part[] | undefined>;

export const isFile = (part: Part | Part[] | undefined): part is MultipartFile => part !== undefined && !Array.isArray(part) && part.type === 'file';

// The refusals that the reading of the body raises by their codes, in the bodies of the other refusals of the hub.
const LIMIT_REFUSALS: Record<string, ErrorBody> = {
    FST_REQ_FILE_TOO_LARGE: { status: 413, error: FILE_TOO_LARGE, message: 'File size exceeds the 10MB limit.' },
    FST_FILES_LIMIT: { status: 400, error: VALIDATION_ERROR, message: 'Only one file can be uploaded.' }
};

const INVALID_MEDIA_TYPE_REFUSAL: ErrorBody = { status: 400, error: INVALID_MEDIA_TYPE, message: 'File MIME type is not allowed for the declared media type.' };

// The refusals of an upload that every upload route answers alike: a file of another format, too large, or a second file.
export const uploadRefusal = (error: FastifyError): ErrorBody | undefined => error instanceof InvalidMediaTypeError ? INVALID_MEDIA_TYPE_REFUSAL : LIMIT_REFUSALS[error.code];

// The routes of the plugin read a multipart body of one file of 10 MiB at most, in memory, its parts attached to the body.
export async function acceptOneFile(plugin: FastifyInstance): Promise<void> {
    await plugin.register(multipart, { attachFieldsToBody: true, limits: { fileSize: MAX_FILE_SIZE_BYTES, files: 1 } });
}

// A body that is not multipart/form-data with a boundary is answered with the native 415 (decision #198); the charset is not judged.
export function requireMultipart(request: FastifyRequest, _reply: FastifyReply, done: HookHandlerDoneFunction): void {
    const contentType = request.headers['content-type'];
    if (!contentType?.match(MULTIPART_FORM_DATA) || !contentType.match(BOUNDARY_PARAMETER)) {
        return done(new errorCodes.FST_ERR_CTP_INVALID_MEDIA_TYPE());
    }
    done();
}
