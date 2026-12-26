import { getCACertificates, setDefaultCACertificates } from "node:tls";
import { inject } from "vitest";

// The clients of the tests (fetch, ws) verify the certificate of the hub, as an application that trusts it: the check of TLS is never switched off.
setDefaultCACertificates([...getCACertificates("default"), inject("hubCertificate").cert]);
