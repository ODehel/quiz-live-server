import { X509Certificate } from "node:crypto";
import { generate } from "selfsigned";
import type { TestProject } from "vitest/node";
import type { HubCertificate } from "../common/hub-certificate.interface";

declare module "vitest" {
    export interface ProvidedContext {
        hubCertificate: HubCertificate;
    }
}

// One throwaway certificate for every hub of the run: no private key is kept in the repository, and no test pays for an RSA key of its own.
// It is not made by the code of the hub: a global setup that reaches a production file has Vitest relate every test to that file, so the
// mutation guard would run the whole suite, in its sandbox, for each change of it.
export default async function provideHubCertificate(project: TestProject): Promise<void> {
    const { private: key, cert } = await generate([{ name: "commonName", value: "Test hub" }], {
        keySize: 2048,
        algorithm: "sha256",
        extensions: [{ name: "subjectAltName", altNames: [{ type: 2, value: "localhost" }, { type: 7, ip: "127.0.0.1" }] }]
    });
    const fingerprint = new X509Certificate(cert).fingerprint256.replaceAll(":", "").toLowerCase();
    project.provide("hubCertificate", { key, cert, fingerprint });
}
