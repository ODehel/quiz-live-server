import { FastifyInstance } from "fastify";
import { WAV_FORMAT } from "../common/media-formats";
import { serveFiles } from "../routes/file-serving";
import { SoundRouteConfiguration } from "./sound-route-configuration.interface";

type SoundFileRouteConfiguration = Pick<SoundRouteConfiguration, "soundFiles" | "uuidValidator" | "tokenValidator" | "tokenDecoder">;

// The names that the files of the jingles are served by (US-017/CA-44): a UUID and the extension of the wav; the group is the UUID of the jingle.
const SOUND_FILENAME_PATTERN = new RegExp(`^(?<soundId>.+)\\.${WAV_FORMAT.extension}$`);

// The files of the jingles are read with any valid token, admin or buzzer (US-017/CA-38 and CA-39, decision #201); a name out of the pattern is not found.
export default function soundFileRoute(app: FastifyInstance, options: SoundFileRouteConfiguration) {
    const contentTypeOf = (filename: string): string | undefined => {
        const soundId = SOUND_FILENAME_PATTERN.exec(filename)?.groups?.soundId;
        return soundId !== undefined && options.uuidValidator.validate(soundId) ? WAV_FORMAT.mimeType : undefined;
    };
    serveFiles(app, '/uploads/sounds/', contentTypeOf, { files: options.soundFiles, tokenValidator: options.tokenValidator, tokenDecoder: options.tokenDecoder });
}
