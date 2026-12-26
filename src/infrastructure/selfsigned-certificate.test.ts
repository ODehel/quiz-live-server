import { createPrivateKey, X509Certificate } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { selfSignedCertificate } from "./selfsigned-certificate";

const CREATION = new Date("2026-12-26T18:00:00Z");

// One certificate for every criterion: an RSA key is slow to make, and nothing here changes it.
let pem: { key: string, cert: string };
let certificate: X509Certificate;

beforeAll(async () => {
    pem = await selfSignedCertificate({ now: () => CREATION });
    certificate = new X509Certificate(pem.cert);
});

describe("US-024/CA-5 - The certificate that the hub makes for itself", () => {
    it("is signed by its own key, which is the key given with it", () => {
        expect(certificate.checkIssued(certificate)).toBe(true);
        expect(certificate.verify(certificate.publicKey)).toBe(true);
        expect(certificate.checkPrivateKey(createPrivateKey(pem.key))).toBe(true);
    });

    it("is named Buzz'O'Live hub, and nothing else", () => {
        expect(certificate.subject).toBe("CN=Buzz'O'Live hub");
    });

    it("is signed with SHA-256", () => {
        expect(certificate.signatureAlgorithm).toBe("sha256WithRSAEncryption");
    });

    it("has an RSA key of 2048 bits, which the TLS 1.2 of the buzzers can use", () => {
        expect(certificate.publicKey.asymmetricKeyType).toBe("rsa");
        expect(certificate.publicKey.asymmetricKeyDetails?.modulusLength).toBe(2048);
    });

    it("is valid from its creation, for ten years", () => {
        expect(certificate.validFromDate).toEqual(CREATION);
        expect(certificate.validToDate).toEqual(new Date("2036-12-26T18:00:00Z"));
    });

    it("has localhost and 127.0.0.1 as alternative names, and no address of the network", () => {
        expect(certificate.subjectAltName).toBe("DNS:localhost, IP Address:127.0.0.1");
    });
});
