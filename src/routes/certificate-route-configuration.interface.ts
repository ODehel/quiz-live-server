import { ProtectionMiddleware, ProtectionOptions } from "../authentication/protection-middleware.interface";

export interface CertificateRouteConfiguration extends ProtectionOptions {
    fingerprint: string;
    middleware: ProtectionMiddleware;
}
