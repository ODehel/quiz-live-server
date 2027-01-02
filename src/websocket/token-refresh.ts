import { TOKEN_EXPIRED, TOKEN_INVALID, TOKEN_MISMATCH } from "../common/error-codes";
import { UserRole } from "../users/user-role";
import { examineToken } from "./token-examination";
import { WS_CLOSE_INVALID_TOKEN, WS_CLOSE_TOKEN_EXPIRED } from "./ws-close-codes";
import { WsRouteConfiguration } from "./ws-route-configuration.interface";

// What a connection is told, then how it is closed, when the token it sends to renew its own is refused.
export interface TokenRefusal {
    error: { type: "error", code: string, message: string };
    close: { code: number, reason: string };
}

const REFUSED_AS_INVALID: TokenRefusal = {
    error: { type: "error", code: TOKEN_INVALID, message: "The provided token is invalid." }, close: WS_CLOSE_INVALID_TOKEN
};
const REFUSED_AS_EXPIRED: TokenRefusal = {
    error: { type: "error", code: TOKEN_EXPIRED, message: "The provided token has already expired." }, close: WS_CLOSE_TOKEN_EXPIRED
};
const REFUSED_AS_MISMATCH: TokenRefusal = {
    error: { type: "error", code: TOKEN_MISMATCH, message: "Token identity does not match the current session." }, close: WS_CLOSE_INVALID_TOKEN
};

// Why the token is refused as the renewal of the token of the subject, whose session has the role; undefined when it renews it. A token that is expired is refused as such,
// whatever its subject and its role: the identity of a token that is not valid is not looked at. A token whose role cannot be read has not the role of the session.
export function refuseRenewal(token: string, subject: string | undefined, role: UserRole, config: Pick<WsRouteConfiguration, "tokenValidator" | "subjectExtractor" | "tokenDecoder">): TokenRefusal | undefined {
    const examination = examineToken(token, config.tokenValidator);
    if (examination === "expired") {
        return REFUSED_AS_EXPIRED;
    }
    if (examination === "invalid") {
        return REFUSED_AS_INVALID;
    }
    const sameIdentity = config.subjectExtractor.extract(token) === subject && config.tokenDecoder.decode(token)?.role === role;
    return sameIdentity ? undefined : REFUSED_AS_MISMATCH;
}
