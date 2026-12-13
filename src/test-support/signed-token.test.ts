import jwt from "jsonwebtoken";
import { describe, expect, it } from "vitest";
import { signedToken } from "./signed-token";

const SECRET = "s".repeat(32);

// The helper that signs the tokens of the tests of the real hub is itself proved here: those tests only mean something
// if the token is signed with the secret given, with the role asked and with the expiry asked.
describe("signedToken: a token signed for real, for a role and an expiry", () => {
    it("signs with the secret given, for the role asked, with HS256", () => {
        const token = signedToken(SECRET, "buzzer");

        const decoded = jwt.verify(token, SECRET, { algorithms: ["HS256"] }) as jwt.JwtPayload;
        expect([decoded.role, decoded.sub]).toEqual(["buzzer", "a-buzzer"]);
    });

    it("is not accepted by another secret", () => {
        const token = signedToken(SECRET, "admin");

        expect(() => jwt.verify(token, "o".repeat(32))).toThrow();
    });

    it("expires one hour after its issue by default", () => {
        const token = signedToken(SECRET, "admin");

        const decoded = jwt.decode(token) as jwt.JwtPayload;
        expect((decoded.exp as number) - (decoded.iat as number)).toBe(3600);
    });

    it("keeps the issue and the expiry that the test chose, to sign a token that is already expired", () => {
        const token = signedToken(SECRET, "admin", { iat: 1_000, exp: 2_000 });

        const decoded = jwt.decode(token) as jwt.JwtPayload;
        expect([decoded.iat, decoded.exp]).toEqual([1_000, 2_000]);
        expect(() => jwt.verify(token, SECRET)).toThrow(/expired/);
    });
});
