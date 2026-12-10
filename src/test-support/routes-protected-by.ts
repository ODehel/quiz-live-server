import { readerAuthenticationMiddleware } from "../authentication/authentication-middleware";
import { QuizServerConfigurations } from "../quiz-server-configuration.interface";

type RouteConfigurations = Omit<QuizServerConfigurations, "server">;

// The configuration of every route of the hub with the protection given and nothing else (no service), the token and WebSocket routes with nothing,
// the files behind the middleware of the readers, as the composition puts them: a test spreads it, then names the configurations of the routes it works on.
export function routesProtectedBy(protection: object): RouteConfigurations {
    return {
        token: {}, ws: {}, theme: protection, question: protection, mediaFile: { ...protection, readerMiddleware: readerAuthenticationMiddleware }, quiz: protection, game: protection,
        sound: { ...protection, readerMiddleware: readerAuthenticationMiddleware }
    } as unknown as RouteConfigurations;
}
