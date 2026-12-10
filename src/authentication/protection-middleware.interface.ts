import { FastifyInstance } from "fastify";
import { TokenDecoder } from "./token-decoder.interface";
import { TokenValidator } from "./token-validator.interface";

export interface ProtectionOptions {
    tokenValidator: TokenValidator;
    tokenDecoder: TokenDecoder;
}

// What protects the routes of an app, injected by the composition (the one of the admin, or the one of the readers for the files):
// it registers its hooks on the app, and the route awaits it before declaring its own.
export type ProtectionMiddleware = (app: FastifyInstance, options: ProtectionOptions) => void | Promise<void>;
