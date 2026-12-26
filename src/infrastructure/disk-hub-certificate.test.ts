import { X509Certificate } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, Mock, vi } from "vitest";
import { CertificatePem } from "../common/hub-certificate.interface";
import { DiskHubCertificate } from "./disk-hub-certificate";
import { selfSignedCertificate } from "./selfsigned-certificate";

let made: CertificatePem;
let another: CertificatePem;
let root: string;
let directory: string;
let keyFile: string;
let certFile: string;
let make: Mock<() => Promise<CertificatePem>>;

beforeAll(async () => {
    const clock = { now: () => new Date() };
    [made, another] = await Promise.all([selfSignedCertificate(clock), selfSignedCertificate(clock)]);
});

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "quiz-hub-certificate-"));
    directory = join(root, "tls");
    keyFile = join(directory, "hub-key.pem");
    certFile = join(directory, "hub-cert.pem");
    make = vi.fn(() => Promise.resolve(made));
});

afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

function read() {
    return new DiskHubCertificate(directory, make).read();
}

// What the directory of the certificate holds, by name: a refusal must leave it as it was.
function files(): Record<string, string> {
    return Object.fromEntries(readdirSync(directory).map(name => [name, readFileSync(join(directory, name), "utf8")]));
}

function given(contents: { key?: string, cert?: string }): void {
    mkdirSync(directory);
    if (contents.key !== undefined) writeFileSync(keyFile, contents.key);
    if (contents.cert !== undefined) writeFileSync(certFile, contents.cert);
}

describe("US-024/CA-1 - Without a certificate nor a key", () => {
    it("makes them, writes them in the directory, which it creates, and gives them", async () => {
        const certificate = await read();

        expect(files()).toEqual({ "hub-key.pem": made.key, "hub-cert.pem": made.cert });
        expect(certificate).toEqual(expect.objectContaining(made));
    });

    it("makes them in a directory that exists already", async () => {
        given({});

        await read();

        expect(files()).toEqual({ "hub-key.pem": made.key, "hub-cert.pem": made.cert });
    });

    it.skipIf(process.platform === "win32")("CA-15 keeps the private key readable by its owner alone (skipped on Windows)", async () => {
        await read();

        expect(statSync(keyFile).mode & 0o777).toBe(0o600);
    });
});

describe("US-024/CA-2 - With a certificate and its key", () => {
    it("gives them again without making any nor writing the files", async () => {
        const first = await read();
        const writtenAt = [statSync(keyFile).mtimeMs, statSync(certFile).mtimeMs];

        const second = await read();

        expect(second).toEqual(first);
        expect(make).toHaveBeenCalledOnce();
        expect([statSync(keyFile).mtimeMs, statSync(certFile).mtimeMs]).toEqual(writtenAt);
    });
});

describe("US-024/CA-9 - The fingerprint", () => {
    it("is the SHA-256 of the certificate in DER, in 64 lower case hexadecimal digits without separator", async () => {
        const { fingerprint } = await read();

        expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
        expect(fingerprint).toBe(new X509Certificate(made.cert).fingerprint256.replaceAll(":", "").toLowerCase());
    });
});

describe("US-024/CA-3 - With files that do not go together", () => {
    const REMEDY = "Restore both files from your backup, or delete both to have a new certificate made: every buzzer must then be paired again.";

    async function refusal(): Promise<string> {
        const before = files();
        const failure: unknown = await read().catch((error: unknown) => error);
        expect(files()).toEqual(before);
        expect(make).not.toHaveBeenCalled();
        return (failure as Error).message;
    }

    it("refuses a key without its certificate, and names the one that is missing", async () => {
        given({ key: made.key });

        expect(await refusal()).toBe(`${certFile} is missing. ${REMEDY}`);
    });

    it("refuses a certificate without its key, and names the one that is missing", async () => {
        given({ cert: made.cert });

        expect(await refusal()).toBe(`${keyFile} is missing. ${REMEDY}`);
    });

    it.each(["", "not a key"])("refuses the key %j, which is not readable PEM", async (key) => {
        given({ key, cert: made.cert });

        expect(await refusal()).toBe(`${keyFile} is not a readable PEM private key. ${REMEDY}`);
    });

    it.each(["", "not a certificate"])("refuses the certificate %j, which is not readable PEM", async (cert) => {
        given({ key: made.key, cert });

        expect(await refusal()).toBe(`${certFile} is not a readable PEM certificate. ${REMEDY}`);
    });

    it("refuses the key of another certificate", async () => {
        given({ key: another.key, cert: made.cert });

        expect(await refusal()).toBe(`${keyFile} is not the key of ${certFile}. ${REMEDY}`);
    });
});

describe("US-024/CA-4 - With a directory or a file that cannot be used", () => {
    it.each(["hub-key.pem", "hub-cert.pem"])("refuses with the cause of the system, and the name of the file, when %s cannot be read", async (name) => {
        given({ key: made.key, cert: made.cert });
        rmSync(join(directory, name));
        mkdirSync(join(directory, name));

        const failure: unknown = await read().catch((error: unknown) => error);
        expect((failure as Error).message).toContain(`Cannot read ${join(directory, name)}: EISDIR`);
        expect((failure as Error).cause).toMatchObject({ code: "EISDIR" });
        expect(make).not.toHaveBeenCalled();
    });

    it("refuses with the cause of the system when the directory cannot be created", async () => {
        writeFileSync(join(root, "a-file"), "");
        directory = join(root, "a-file", "tls");

        await expect(read()).rejects.toThrow("a-file");
    });

    it("never replaces a file that appeared since it looked", async () => {
        make.mockImplementation(() => {
            given({ key: another.key });
            return Promise.resolve(made);
        });

        await expect(read()).rejects.toThrow("EEXIST");
        expect(files()).toEqual({ "hub-key.pem": another.key });
    });

    it("takes back the key that it wrote when the certificate cannot be written", async () => {
        make.mockImplementationOnce(() => {
            given({ cert: another.cert });
            return Promise.resolve(made);
        });

        await expect(read()).rejects.toThrow("EEXIST");
        expect(files()).toEqual({ "hub-cert.pem": another.cert });
    });
});
