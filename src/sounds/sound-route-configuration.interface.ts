import { ProtectionMiddleware } from "../authentication/protection-middleware.interface";
import { TokenDecoder } from "../authentication/token-decoder.interface";
import { TokenValidator } from "../authentication/token-validator.interface";
import { MediaFiles } from "../common/media-files.interface";
import { UuidValidator } from "../common/uuid-validator.interface";
import { SoundService } from "./sound-service.interface";

export interface SoundRouteConfiguration {
    soundService: SoundService;
    // The files of the jingles, as the buzzers and the admin read them (US-017/CA-38 to CA-45).
    soundFiles: MediaFiles;
    // The protection of the files of the jingles, which lets any valid token in, admin or buzzer (decision #201); the other routes of the jingles are behind middleware.
    readerMiddleware: ProtectionMiddleware;
    uuidValidator: UuidValidator;
    tokenValidator: TokenValidator;
    tokenDecoder: TokenDecoder;
    middleware: ProtectionMiddleware;
}
