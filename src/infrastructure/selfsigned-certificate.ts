import { generate } from "selfsigned";
import { Clock } from "../common/clock.interface";
import { CertificatePem } from "../common/hub-certificate.interface";

const VALIDITY_YEARS = 10;

// The certificate that the hub makes for itself (US-024/CA-5): the buzzers pin its fingerprint, so it names no address of the network, which
// changes from a computer to another. RSA 2048 is what the TLS 1.2 of the buzzers can use.
export async function selfSignedCertificate(clock: Clock): Promise<CertificatePem> {
    const creation = clock.now();
    const expiry = new Date(creation);
    expiry.setFullYear(expiry.getFullYear() + VALIDITY_YEARS);
    const generated = await generate([{ name: "commonName", value: "Buzz'O'Live hub" }], {
        algorithm: "sha256",
        keySize: 2048,
        notBeforeDate: creation,
        notAfterDate: expiry,
        extensions: [{ name: "subjectAltName", altNames: [{ type: 2, value: "localhost" }, { type: 7, ip: "127.0.0.1" }] }]
    });
    return { key: generated.private, cert: generated.cert };
}
