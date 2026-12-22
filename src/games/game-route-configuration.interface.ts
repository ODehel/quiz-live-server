import { ProtectionMiddleware } from "../authentication/protection-middleware.interface";
import { TokenDecoder } from "../authentication/token-decoder.interface";
import { TokenValidator } from "../authentication/token-validator.interface";
import { UuidValidator } from "../common/uuid-validator.interface";
import { GameResultsService } from "./game-results-service.interface";
import { GameService } from "./game-service.interface";

export interface GameRouteConfiguration {
    gameService: GameService;
    gameResultsService: GameResultsService;
    uuidValidator: UuidValidator;
    tokenValidator: TokenValidator;
    tokenDecoder: TokenDecoder;
    middleware: ProtectionMiddleware;
}
