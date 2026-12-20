import { describe, expect, it } from "vitest";
import { examineToken } from "./token-examination";

type Inspection = { valid: boolean, reason: string };

function validatorSaying(inspection: Inspection) {
    return { inspectToken: (token: string) => (token === "the-token" ? inspection : { valid: false, reason: "invalid" }) };
}

// US-021 and US-009: one examination of a token, shared by the authentication and by the renewal of a connection.
describe("Token examination", () => {
    it("US-021/CA-14 examines a token that the validator finds expired as expired, whatever its validity says", () => {
        expect(examineToken("the-token", validatorSaying({ valid: true, reason: "expired" }))).toBe("expired");
        expect(examineToken("the-token", validatorSaying({ valid: false, reason: "expired" }))).toBe("expired");
    });

    it("US-021/CA-15 examines a token that the validator refuses for another reason as invalid", () => {
        expect(examineToken("the-token", validatorSaying({ valid: false, reason: "invalid" }))).toBe("invalid");
    });

    it("US-021/CA-13 examines a token that the validator accepts as valid", () => {
        expect(examineToken("the-token", validatorSaying({ valid: true, reason: "valid" }))).toBe("valid");
    });

    it("examines the token it is given, not another one", () => {
        expect(examineToken("another-token", validatorSaying({ valid: true, reason: "valid" }))).toBe("invalid");
    });
});
