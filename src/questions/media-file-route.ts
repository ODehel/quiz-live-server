import { FastifyInstance } from "fastify";
import { serveFiles } from "../routes/file-serving";
import { MEDIA_FILENAME_PATTERN, MEDIA_FORMATS } from "./media-format";
import { QuestionRouteConfiguration } from "./question-route-configuration.interface";

type MediaFileRouteConfiguration = Pick<QuestionRouteConfiguration, "mediaFiles" | "uuidValidator" | "tokenValidator" | "tokenDecoder">;

// The two groups that the pattern always captures when it accepts a name.
type MediaFileName = { questionId: string; extension: string };

// The type of the content of a file is the one of the format of its extension (decision #199).
const CONTENT_TYPES = new Map(Object.values(MEDIA_FORMATS).map(format => [format.extension, format.mimeType]));

// The media files are read with any valid token, admin or buzzer (decision #199); a name out of the pattern or without a file is not found.
export default function mediaFileRoute(app: FastifyInstance, options: MediaFileRouteConfiguration) {
    // The type of the content of the file, undefined when its name is not the one of a file of the uploads.
    const contentTypeOf = (filename: string): string | undefined => {
        const name = MEDIA_FILENAME_PATTERN.exec(filename)?.groups as MediaFileName | undefined;
        return name !== undefined && options.uuidValidator.validate(name.questionId) ? CONTENT_TYPES.get(name.extension) : undefined;
    };
    serveFiles(app, '/uploads/questions/', contentTypeOf, { files: options.mediaFiles, tokenValidator: options.tokenValidator, tokenDecoder: options.tokenDecoder });
}
