import { describe, it, expect } from "vitest";
import jwt from "jsonwebtoken";
import { JwtValidator } from "./jwt-validator";

const SECRET = "a-secret-that-signs-the-tokens-0123456789";
const OTHER_SECRET = "another-secret-that-signs-tokens-01234567";
const CLAIMS = { sub: "a-subject", role: "buzzer" };

// The tokens are signed for real and nothing of jsonwebtoken is stubbed: only its real verification can tell them apart.
describe("JWT validator (US-009/CA-5)", () => {
    const validator = new JwtValidator(SECRET);

    it("accepts a token signed with HS256 and the secret, not expired yet", () => {
        const token = jwt.sign(CLAIMS, SECRET, { algorithm: "HS256", expiresIn: 60 });

        expect(validator.validateToken(token)).toBe(true);
        expect(validator.inspectToken(token)).toEqual({ valid: true, reason: "valid" });
    });

    it.each([
        ["is not a JWT", "atoken"],
        ["is signed with another secret", jwt.sign(CLAIMS, OTHER_SECRET, { algorithm: "HS256", expiresIn: 60 })],
        ["is not signed (alg none)", jwt.sign(CLAIMS, null, { algorithm: "none", expiresIn: 60 })],
        ["is signed with the secret, but with HS384", jwt.sign(CLAIMS, SECRET, { algorithm: "HS384", expiresIn: 60 })],
        ["is signed with the secret, but with HS512", jwt.sign(CLAIMS, SECRET, { algorithm: "HS512", expiresIn: 60 })]
    ])("refuses as invalid a token that %s", (_name, token) => {
        expect(validator.validateToken(token)).toBe(false);
        expect(validator.inspectToken(token)).toEqual({ valid: false, reason: "invalid" });
    });

    it("refuses as expired a token signed with the secret whose expiry is past", () => {
        const token = jwt.sign(CLAIMS, SECRET, { algorithm: "HS256", expiresIn: -1 });

        expect(validator.validateToken(token)).toBe(false);
        expect(validator.inspectToken(token)).toEqual({ valid: false, reason: "expired" });
    });
});
