import { inject } from "vitest";
import { readerAuthenticationMiddleware } from "../authentication/authentication-middleware";
import { ProtectionMiddleware, ProtectionOptions } from "../authentication/protection-middleware.interface";
import { QuizServerConfigurations } from "../quiz-server-configuration.interface";

type RouteConfigurations = Omit<QuizServerConfigurations, "server">;

// The configuration of every route of the hub with the protection given and nothing else (no service), the fingerprint of the certificate of the run, the token and WebSocket routes with nothing,
// no application, the files behind the middleware of the readers, as the composition puts them: a test spreads it, then names the configurations of the routes it works on.
// The files of the questions have no other middleware than the one of the readers: the one of the admin is not given to them.
export function routesProtectedBy({ middleware, ...tokens }: Partial<ProtectionOptions> & { middleware: ProtectionMiddleware }): RouteConfigurations {
    const protection = { ...tokens, middleware };
    return {
        token: {}, ws: {}, theme: protection, question: protection, mediaFile: { ...tokens, readerMiddleware: readerAuthenticationMiddleware }, quiz: protection, game: protection,
        sound: { ...protection, readerMiddleware: readerAuthenticationMiddleware },
        certificate: { ...protection, fingerprint: inject("hubCertificate").fingerprint }, application: new Map()
    } as unknown as RouteConfigurations;
}
