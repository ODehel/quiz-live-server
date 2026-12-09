import { FastifyInstance } from "fastify";
import { TokenValidator } from "./token-validator.interface";
import { TokenDecoder } from "./token-decoder.interface";
import { UserRole } from "../users/user-role";
import { FORBIDDEN, UNAUTHORIZED } from "../common/error-codes";
import { sendErrorBody } from "../common/send-error-body";
import { DecodedToken } from "./decoded-token.interface";

interface ProtectionOptions {
    tokenValidator: TokenValidator;
    tokenDecoder: TokenDecoder;
}

export default function authenticationMiddleware(app: FastifyInstance, options: ProtectionOptions) {
    protect(app, options, decodedToken => decodedToken?.role === UserRole.ADMIN);
}

// The media files (US-016/CA-33, decision #199) are read by the buzzers and by the admin: any token whose role can be read.
export function readerAuthenticationMiddleware(app: FastifyInstance, options: ProtectionOptions) {
    protect(app, options, decodedToken => decodedToken !== undefined);
}

// Every request of the routes of the app is refused with 401 without a valid token, then with 403 when the role of its token is not allowed.
function protect(app: FastifyInstance, options: ProtectionOptions, isAllowed: (decodedToken: DecodedToken | undefined) => boolean) {
    const { tokenValidator, tokenDecoder } = options;
    app.addHook('onRequest', async (request, reply) => {
        const token = getToken(request.headers.authorization);
        if (token === undefined || !tokenValidator.validateToken(token)) {
            sendErrorBody(reply, {
                status: 401,
                error: UNAUTHORIZED,
                message: 'Authentication token is missing or invalid.'
            });
        } else if (!isAllowed(tokenDecoder.decode(token))) {
            sendErrorBody(reply, {
                status: 403,
                error: FORBIDDEN,
                message: 'You do not have permission to perform this action.'
            });
        }
    });
}

function getToken(authorization: string | undefined): string | undefined {
    return  authorization?.substring(7);
}
