// A private key and its certificate, both in PEM.
export interface CertificatePem {
    key: string;
    cert: string;
}

// What the hub presents in TLS, with the fingerprint that the buzzers pin: the SHA-256 of the certificate in DER, in lower case hexadecimal (US-024/CA-9).
export interface HubCertificate extends CertificatePem {
    fingerprint: string;
}
