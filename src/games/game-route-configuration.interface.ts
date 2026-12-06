import { FastifyInstance } from "fastify";
import { TokenDecoder } from "../authentication/token-decoder.interface";
import { TokenValidator } from "../authentication/token-validator.interface";
import { UuidValidator } from "../common/uuid-validator.interface";
import { GameService } from "./game-service.interface";

export interface GameRouteConfiguration {
    gameService: GameService;
    uuidValidator: UuidValidator;
    tokenValidator: TokenValidator;
    tokenDecoder: TokenDecoder;
    middleware: (app: FastifyInstance, options: { tokenValidator: TokenValidator, tokenDecoder: TokenDecoder }) => void | Promise<void>;
}
