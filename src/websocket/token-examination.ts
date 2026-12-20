import { TokenValidator } from "../authentication/token-validator.interface";

// What the validator finds of a token: past its expiration, refused for any other reason, or accepted.
export type TokenExamination = "expired" | "invalid" | "valid";

// An expired token is examined as expired whatever its validity says, and before any other refusal.
export function examineToken(token: string, tokenValidator: Pick<TokenValidator, "inspectToken">): TokenExamination {
    const inspection = tokenValidator.inspectToken(token);
    if (inspection.reason === "expired") {
        return "expired";
    }
    return inspection.valid ? "valid" : "invalid";
}
