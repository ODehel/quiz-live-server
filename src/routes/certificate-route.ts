import { FastifyInstance } from "fastify";
import { CertificateRouteConfiguration } from "./certificate-route-configuration.interface";

// The fingerprint that the admin gives to a buzzer when it is paired (US-024/CA-9 and CA-10).
export default async function certificateRoute(app: FastifyInstance, { fingerprint, middleware, tokenValidator, tokenDecoder }: CertificateRouteConfiguration) {
    await middleware(app, { tokenValidator, tokenDecoder });

    app.get('/api/v1/certificate/fingerprint', () => ({ fingerprint }));
}
