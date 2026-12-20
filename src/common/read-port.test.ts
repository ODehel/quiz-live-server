import { describe, expect, it } from "vitest";
import { readDiscoveryPort, readPort } from "./read-port";

// One rule for every port of the hub (US-001/CA-7), read from its own variable with its own default.
describe.each([
    { name: "PORT", read: readPort, defaultPort: 3000, defaultCa: "US-001/CA-5", ruleCa: "US-001/CA-7" },
    { name: "DISCOVERY_PORT", read: readDiscoveryPort, defaultPort: 47000, defaultCa: "US-023/CA-1", ruleCa: "US-023/CA-4" }
])("listening port $name", ({ name, read, defaultPort, defaultCa, ruleCa }) => {
    const refusal = `${name} must be an integer between 1 and 65535.`;
    const of = (value: string): Record<string, string> => ({ [name]: value });

    it(`${defaultCa} has its default when the variable is absent`, () => {
        expect(read({})).toBe(defaultPort);
    });
    it(`${defaultCa} reads the port written in the variable`, () => {
        expect(read(of("8080"))).toBe(8080);
        expect(read(of("4321"))).toBe(4321);
    });
    it(`${ruleCa} accepts the lowest port, 1`, () => {
        expect(read(of("1"))).toBe(1);
    });
    it(`${ruleCa} accepts the highest port, 65535`, () => {
        expect(read(of("65535"))).toBe(65535);
    });
    it(`${ruleCa} accepts leading zeros (decision #45)`, () => {
        expect(read(of("08080"))).toBe(8080);
    });
    it(`${ruleCa} refuses an empty value, which does not mean absent`, () => {
        expect(() => read(of(""))).toThrow(refusal);
    });
    it(`${ruleCa} refuses a value that is not a number`, () => {
        expect(() => read(of("abc"))).toThrow(refusal);
    });
    it(`${ruleCa} refuses a value followed by letters`, () => {
        expect(() => read(of("8080abc"))).toThrow(refusal);
    });
    it(`${ruleCa} refuses a decimal value`, () => {
        expect(() => read(of("80.5"))).toThrow(refusal);
    });
    it(`${ruleCa} refuses a value in exponential notation`, () => {
        expect(() => read(of("1e3"))).toThrow(refusal);
    });
    it(`${ruleCa} refuses the value 0`, () => {
        expect(() => read(of("0"))).toThrow(refusal);
    });
    it(`${ruleCa} refuses the value 00 written with zeros only`, () => {
        expect(() => read(of("00"))).toThrow(refusal);
    });
    it(`${ruleCa} refuses a negative value`, () => {
        expect(() => read(of("-1"))).toThrow(refusal);
    });
    it(`${ruleCa} refuses a value above 65535`, () => {
        expect(() => read(of("65536"))).toThrow(refusal);
    });
    it(`${ruleCa} refuses a value with a leading space`, () => {
        expect(() => read(of(" 8080"))).toThrow(refusal);
    });
    it(`${ruleCa} refuses a value with a trailing space`, () => {
        expect(() => read(of("8080 "))).toThrow(refusal);
    });
    it(`${ruleCa} refuses a value with a plus sign`, () => {
        expect(() => read(of("+8080"))).toThrow(refusal);
    });
    it(`${ruleCa} refuses a value with a tab before the digits`, () => {
        expect(() => read(of(" \t8080"))).toThrow(refusal);
    });
    it(`${ruleCa} refuses a value written in hexadecimal`, () => {
        expect(() => read(of("0x1F90"))).toThrow(refusal);
    });
    it(`${ruleCa} refuses a value written with non-ASCII digits`, () => {
        expect(() => read(of("\u0668\u0660\u0668\u0660"))).toThrow(refusal);
        expect(() => read(of("\uFF18\uFF10\uFF18\uFF10"))).toThrow(refusal);
    });
    it(`${ruleCa} refuses a value with a digit separator`, () => {
        expect(() => read(of("8_080"))).toThrow(refusal);
    });
    it(`${ruleCa} does not repeat the value of an invalid value in the message`, () => {
        expect(() => read(of("secret-value"))).toThrow(new RegExp(`^(?!.*secret-value).*${name}.*$`));
        expect(() => read(of("99999"))).toThrow(new RegExp(`^(?!.*99999).*${name}.*$`));
    });
});
