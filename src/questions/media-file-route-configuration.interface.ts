import { ProtectionMiddleware } from "../authentication/protection-middleware.interface";
import { TokenDecoder } from "../authentication/token-decoder.interface";
import { TokenValidator } from "../authentication/token-validator.interface";
import { MediaFiles } from "../common/media-files.interface";
import { UuidValidator } from "../common/uuid-validator.interface";

export interface MediaFileRouteConfiguration {
    // The media files of the questions, as the buzzers and the admin read them (US-016/CA-33 to CA-39).
    mediaFiles: MediaFiles;
    uuidValidator: UuidValidator;
    tokenValidator: TokenValidator;
    tokenDecoder: TokenDecoder;
    // Lets any valid token in, admin or buzzer (decision #199).
    readerMiddleware: ProtectionMiddleware;
}
