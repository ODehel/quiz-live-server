import { FastifyInstance } from "fastify";
import { WAV_FORMAT } from "../common/media-formats";
import { serveFiles } from "../routes/file-serving";
import { SOUND_FILENAME_PATTERN, SOUND_FILES_URL } from "./sound-file";
import { SoundRouteConfiguration } from "./sound-route-configuration.interface";

type SoundFileRouteConfiguration = Pick<SoundRouteConfiguration, "soundFiles" | "readerMiddleware" | "uuidValidator" | "tokenValidator" | "tokenDecoder">;

// The files of the jingles are read with any valid token, admin or buzzer (US-017/CA-38 and CA-39, decision #201); a name out of the pattern is not found.
export default async function soundFileRoute(app: FastifyInstance, options: SoundFileRouteConfiguration) {
    const contentTypeOf = (filename: string): string | undefined => {
        const soundId = SOUND_FILENAME_PATTERN.exec(filename)?.groups?.soundId;
        return soundId !== undefined && options.uuidValidator.validate(soundId) ? WAV_FORMAT.mimeType : undefined;
    };
    await serveFiles(app, SOUND_FILES_URL, contentTypeOf, { files: options.soundFiles, tokenValidator: options.tokenValidator, tokenDecoder: options.tokenDecoder, middleware: options.readerMiddleware });
}
