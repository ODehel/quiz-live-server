import { describe, expect, it } from "vitest";
import { readMaxWsConnectionsPerMinute } from "./read-max-ws-connections-per-minute";

const refusal = "MAX_WS_CONNECTIONS_PER_MINUTE must be an integer between 1 and 2147483647, written with digits only.";

describe("WebSocket connections per minute ceiling", () => {
    it("US-009/CA-26 defaults to 15 when MAX_WS_CONNECTIONS_PER_MINUTE is absent", () => {
        expect(readMaxWsConnectionsPerMinute({})).toBe(15);
    });
    it.each([["3", 3], ["250", 250], ["1", 1], ["2147483647", 2147483647], ["0015", 15]])("US-009/CA-26 reads the ceiling %j as %i", (written, ceiling) => {
        expect(readMaxWsConnectionsPerMinute({ MAX_WS_CONNECTIONS_PER_MINUTE: written })).toBe(ceiling);
    });
    it.each([
        ["an empty value, which does not mean absent", ""],
        ["blanks only", "  \t"],
        ["a value with a blank around it", " 5"],
        ["zero", "0"],
        ["a negative value", "-1"],
        ["a signed value", "+5"],
        ["a decimal value", "1.5"],
        ["an exponent", "1e3"],
        ["hexadecimal", "0x10"],
        ["text", "abc"],
        ["non-ASCII digits", "٥"],
        ["a digit separator", "1_000"],
        ["a ceiling above 2147483647", "2147483648"],
        ["a very long run of digits", "9".repeat(400)]
    ])("US-009/CA-26 refuses %s", (_name, written) => {
        expect(() => readMaxWsConnectionsPerMinute({ MAX_WS_CONNECTIONS_PER_MINUTE: written })).toThrow(refusal);
    });
    it("US-009/CA-26 does not repeat the value of an invalid MAX_WS_CONNECTIONS_PER_MINUTE in the message", () => {
        expect(() => readMaxWsConnectionsPerMinute({ MAX_WS_CONNECTIONS_PER_MINUTE: "secret-value" })).toThrow(/^(?!.*secret-value).*MAX_WS_CONNECTIONS_PER_MINUTE.*$/);
        expect(() => readMaxWsConnectionsPerMinute({ MAX_WS_CONNECTIONS_PER_MINUTE: "2147483648" })).toThrow(/^(?!.*2147483648).*MAX_WS_CONNECTIONS_PER_MINUTE.*$/);
    });
});
