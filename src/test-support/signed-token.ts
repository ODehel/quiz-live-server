import jwt from "jsonwebtoken";

const ONE_HOUR_S = 3600;

// The issue and the expiry of a token, in seconds since the epoch: to sign a token that is already expired.
export type TokenTiming = { iat: number, exp: number };

// Signs for real, with the JWT_SECRET of the hub under test, the token that a client of the role would send.
// By default the token is valid for one hour from now.
export function signedToken(secret: string, role: string, timing?: TokenTiming): string {
    const claims = { sub: "a-" + role, role };
    return timing === undefined
        ? jwt.sign(claims, secret, { algorithm: "HS256", expiresIn: ONE_HOUR_S })
        : jwt.sign({ ...claims, ...timing }, secret, { algorithm: "HS256" });
}
