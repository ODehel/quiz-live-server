import { FastifyInstance } from "fastify";
import { TokenDecoder } from "../authentication/token-decoder.interface";
import { TokenValidator } from "../authentication/token-validator.interface";
import { MediaFiles } from "../common/media-files.interface";
import { UuidValidator } from "../common/uuid-validator.interface";
import { FileMiddleware } from "../routes/file-serving";
import { SoundService } from "./sound-service.interface";

export interface SoundRouteConfiguration {
    soundService: SoundService;
    // The files of the jingles, as the buzzers and the admin read them (US-017/CA-38 to CA-45).
    soundFiles: MediaFiles;
    // The protection of the files of the jingles, which lets any valid token in, admin or buzzer (decision #201); the other routes of the jingles are behind middleware.
    readerMiddleware: FileMiddleware;
    uuidValidator: UuidValidator;
    tokenValidator: TokenValidator;
    tokenDecoder: TokenDecoder;
    middleware: (app: FastifyInstance, options: { tokenValidator: TokenValidator, tokenDecoder: TokenDecoder }) => void | Promise<void>;
}
