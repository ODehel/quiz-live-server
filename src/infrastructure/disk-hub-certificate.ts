import { createHash, createPrivateKey, KeyObject, X509Certificate } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CertificatePem, HubCertificate } from "../common/hub-certificate.interface";

const REMEDY = "Restore both files from your backup, or delete both to have a new certificate made: every buzzer must then be paired again.";

// The certificate of the hub and its key, kept in a directory (US-024/CA-1 to CA-4). They are made once, when neither exists: a buzzer pins the
// fingerprint of the certificate, so files that do not go together are refused and never replaced.
export class DiskHubCertificate {
    private readonly keyFile: string;
    private readonly certFile: string;

    constructor(private readonly directory: string, private readonly make: () => Promise<CertificatePem>) {
        this.keyFile = join(directory, "hub-key.pem");
        this.certFile = join(directory, "hub-cert.pem");
    }

    async read(): Promise<HubCertificate> {
        const key = await contentOf(this.keyFile);
        const cert = await contentOf(this.certFile);
        if (key === undefined && cert === undefined) {
            return this.checked(await this.create());
        }
        if (key === undefined) throw refusal(`${this.keyFile} is missing.`);
        if (cert === undefined) throw refusal(`${this.certFile} is missing.`);
        return this.checked({ key, cert });
    }

    // The flag refuses to write over a file that another hub would have made in the meantime.
    private async create(): Promise<CertificatePem> {
        const made = await this.make();
        await mkdir(this.directory, { recursive: true });
        await writeFile(this.keyFile, made.key, { flag: "wx", mode: 0o600 });
        await this.writeCertificate(made.cert);
        return made;
    }

    // A key left alone would have the next startup refused: the one that was just written goes away with the failure.
    private async writeCertificate(cert: string): Promise<void> {
        try {
            await writeFile(this.certFile, cert, { flag: "wx" });
        } catch (error) {
            await rm(this.keyFile);
            throw error;
        }
    }

    private checked({ key, cert }: CertificatePem): HubCertificate {
        const privateKey = this.parseKey(key);
        const certificate = this.parseCertificate(cert);
        if (!certificate.checkPrivateKey(privateKey)) throw refusal(`${this.keyFile} is not the key of ${this.certFile}.`);
        return { key, cert, fingerprint: createHash("sha256").update(certificate.raw).digest("hex") };
    }

    // The cause given by OpenSSL is left out: it says nothing to the one who reads the console.
    private parseKey(pem: string): KeyObject {
        try {
            return createPrivateKey(pem);
        } catch {
            throw refusal(`${this.keyFile} is not a readable PEM private key.`);
        }
    }

    private parseCertificate(pem: string): X509Certificate {
        try {
            return new X509Certificate(pem);
        } catch {
            throw refusal(`${this.certFile} is not a readable PEM certificate.`);
        }
    }
}

function refusal(cause: string): Error {
    return new Error(`${cause} ${REMEDY}`);
}

// Undefined when the file does not exist; any other failure is a refusal that names the file, which the system does not always do.
async function contentOf(file: string): Promise<string | undefined> {
    try {
        return await readFile(file, "utf8");
    } catch (error) {
        const { code, message } = error as NodeJS.ErrnoException;
        if (code === "ENOENT") return undefined;
        throw new Error(`Cannot read ${file}: ${message}`, { cause: error });
    }
}
