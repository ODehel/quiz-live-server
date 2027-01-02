import { TokenValidator } from "./token-validator.interface";
import jwt from "jsonwebtoken";
import { JWT_ALGORITHM } from "./jwt-algorithm";

export class JwtValidator implements TokenValidator {
    private secretKey: string;
    constructor(secretKey: string) {
        this.secretKey = secretKey;
    }
    validateToken(token: string): boolean {
        try {
            this.verify(token);
            return true;
        } catch {
            return false;
        }
    }
    inspectToken(token: string): { valid: boolean, reason: string } {
        try {
            this.verify(token);
            return { valid: true, reason: "valid" };
        } catch (error) {
            if (error instanceof jwt.TokenExpiredError)
                return { valid: false, reason: "expired" };
            return { valid: false, reason: "invalid" };
        }
    }
    // Throws when the token is refused.
    private verify(token: string): void {
        jwt.verify(token, this.secretKey, { algorithms: [JWT_ALGORITHM] });
    }
}
