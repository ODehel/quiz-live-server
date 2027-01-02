import { User } from "../users/user.interface";
import { toRoleLabel } from "../users/role-label";
import { Token } from "./token.interface";
import { TokenGenerator } from "./token-generator.interface";
import jwt from "jsonwebtoken";
import { JWT_ALGORITHM } from "./jwt-algorithm";

export class JwtGenerator implements TokenGenerator {
    private secretKey: string;
    private duration: number;

    constructor(secretKey: string, duration: number) {
        this.secretKey = secretKey;
        this.duration = duration;
    }

    generateToken(user: User): Token {
        const payload = {
                sub: user.id,
                role: toRoleLabel(user.role)
            };
            const options: jwt.SignOptions = {
                expiresIn: this.duration,
                algorithm: JWT_ALGORITHM
            };
        const token = jwt.sign(payload, this.secretKey, options);
        return {
            token: token,
            expiresIn: this.duration,
            tokenType: "Bearer"
        };
    }
}
