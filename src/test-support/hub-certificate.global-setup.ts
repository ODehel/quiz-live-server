import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestProject } from "vitest/node";
import { HubCertificate } from "../common/hub-certificate.interface";
import { DiskHubCertificate } from "../infrastructure/disk-hub-certificate";
import { selfSignedCertificate } from "../infrastructure/selfsigned-certificate";

declare module "vitest" {
    export interface ProvidedContext {
        hubCertificate: HubCertificate;
    }
}

// One throwaway certificate for every hub of the run, made by the code of the hub itself: no private key is kept in the repository, and no
// test pays for an RSA key of its own.
export default async function provideHubCertificate(project: TestProject): Promise<void> {
    const directory = mkdtempSync(join(tmpdir(), "quiz-test-certificate-"));
    try {
        project.provide("hubCertificate", await new DiskHubCertificate(directory, () => selfSignedCertificate({ now: () => new Date() })).read());
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
}
