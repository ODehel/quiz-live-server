import { describe, expect, it } from "vitest";
import { answerToDiscovery } from "./discovery-answer";

const REQUEST = Buffer.from("BUZZOLIVE?HUB", "ascii");

describe("answer to a buzzer looking for the hub", () => {
    it("US-023/CA-2 answers the 13 ASCII bytes BUZZOLIVE?HUB with the service and the HTTP port of the hub, on one line of JSON", () => {
        expect(REQUEST).toHaveLength(13);
        expect(answerToDiscovery(REQUEST, 3000)).toBe('{"service":"buzzolive-hub","port":3000}');
    });

    it.each([1, 8080, 65535])("US-023/CA-2 writes the HTTP port %i as a JSON integer, within 128 bytes", (httpPort) => {
        const answer = answerToDiscovery(REQUEST, httpPort) ?? "";

        expect(JSON.parse(answer)).toEqual({ service: "buzzolive-hub", port: httpPort });
        expect(answer).toContain(`"port":${httpPort}}`);
        expect(answer).not.toContain("\n");
        expect(Buffer.byteLength(answer)).toBeLessThanOrEqual(128);
    });

    it.each([
        ["another text", "HELLO"],
        ["13 other bytes", "BUZZOLIVE!HUB"],
        ["a prefix of the request", "BUZZOLIVE?"],
        ["the request in lower case", "buzzolive?hub"],
        ["the request followed by a line feed", "BUZZOLIVE?HUB\n"],
        ["the request followed by a byte", "BUZZOLIVE?HUBX"],
        ["the request after a space", " BUZZOLIVE?HUB"],
        ["the request ending with a zero byte", "BUZZOLIVE?HUB\0"],
        ["an empty datagram", ""]
    ])("US-023/CA-3 does not answer %s", (_name, datagram) => {
        expect(answerToDiscovery(Buffer.from(datagram, "latin1"), 3000)).toBeUndefined();
    });
});
