import { useInvalidJsonErrorHandler } from "./common/invalid-json-error-handler";
import Fastify, { FastifyInstance, LogController, InjectOptions, LightMyRequestResponse } from 'fastify';
import fastifyWebsocket from '@fastify/websocket';
import { QuizServerConfigurations } from './quiz-server-configuration.interface';
import applicationRoute, { APPLICATION_PAGE } from './routes/application-route';
import healthRoute from './routes/health-route';
import wsRoute from './websocket/ws-route';
import tokenRoute from './authentication/token-route';
import themeRoute from './themes/theme-route';
import questionRoute from './questions/question-route';
import mediaFileRoute from './questions/media-file-route';
import quizRoute from './quizzes/quiz-route';
import gameRoute from './games/game-route';
import certificateRoute from './routes/certificate-route';
import notFoundRoute from './routes/not-found-route';
import soundRoute from './sounds/sound-route';
import { RouteCatalog } from './routes/route-catalog';
import { journalHttpRequests } from './common/http-journal';
import { firstExternalIpv4 } from './common/first-external-ipv4';

export class QuizServer {
    private app: FastifyInstance;
    private configurations: QuizServerConfigurations;
    private routeCatalog: RouteCatalog = new RouteCatalog();

    constructor(configurations: QuizServerConfigurations) {
        const { logger, requestIds, certificate } = configurations.server;
        this.app = Fastify({
            https: { key: certificate.key, cert: certificate.cert, minVersion: 'TLSv1.2' },
            loggerInstance: logger,
            // The journal writes HTTP_REQUEST and HTTP_RESPONSE (US-022 CA-20, CA-21): the native lines of Fastify would double them.
            // The id of a request is its correlation id (US-022 CA-16), written as such on every line of its journal (CA-10).
            logController: new LogController({ disableRequestLogging: true, requestIdLogLabel: 'correlation_id' }),
            genReqId: () => requestIds.generate(),
            exposeHeadRoutes: false
        });
        this.configurations = configurations;
    }

    async start(): Promise<void> {
        this.registerRoutes();
        // The buzzers may look for the hub as soon as it listens: it answers them first (US-023/CA-1), and does not listen if it cannot (CA-5).
        await this.configurations.server.discovery.start();
        await this.app.listen({ port: this.configurations.server.port, host: '0.0.0.0' });
        console.log("🚀 Server started at " + this.formatDateNow());
        console.log(this.formatMessageWithIpAndPort());
        // What the buzzers pin, for the one who looks for why a buzzer refuses this hub (US-024/CA-11).
        console.log(`🔒 Certificate SHA-256: ${this.configurations.server.certificate.fingerprint}`);
    }

    async inject(options: InjectOptions | string): Promise<LightMyRequestResponse> {
        return await this.app.inject(options);
    }

    async stop(): Promise<void> {
        await this.app.close();
        await this.configurations.server.discovery.stop();
    }

    private registerRoutes() {
        this.app.addHook('onRoute', (routeOptions) => {
            if (routeOptions.url.startsWith('/api/v1/')) {
                [routeOptions.method].flat().forEach(method => this.routeCatalog.add(method, routeOptions.url));
            }
        });
        journalHttpRequests(this.app);
        this.app.register(fastifyWebsocket);
        this.app.register(healthRoute, { clock: this.configurations.server.clock, uptime: this.configurations.server.uptime, version: this.configurations.server.version });
        this.app.register(wsRoute, this.configurations.ws);
        this.app.register(applicationRoute, { files: this.configurations.application });
        // /api/v1/health, /ws et les fichiers de l'application sont enregistrés avant le compteur : ils n'en héritent pas (#160 pour la santé, #96 (a) reste ouvert pour /ws, US-025 CA-6 pour les fichiers).
        // Le compteur est posé avant tout autre plugin de l'API : son hook `onRequest` passe avant l'authentification, le rôle, le 405 et le 404.
        this.app.register(async (api) => {
            await this.configurations.server.rateLimitMiddleware(api);
            useInvalidJsonErrorHandler(api);
            api.register(tokenRoute, this.configurations.token);
            api.register(certificateRoute, this.configurations.certificate);
            this.registerResourceRoutes(api);
            api.register(notFoundRoute, { routeCatalog: this.routeCatalog, tokenValidator: this.configurations.theme.tokenValidator, tokenDecoder: this.configurations.theme.tokenDecoder, publicUrls: ['/api/v1/token', '/api/v1/health'], applicationPage: this.configurations.application.get(APPLICATION_PAGE) });
        });
    }

    // The routes of the resources, in the order of their registration: the one of the 405 and the 404 comes after them all.
    private registerResourceRoutes(api: FastifyInstance) {
        api.register(themeRoute, this.configurations.theme);
        api.register(questionRoute, this.configurations.question);
        api.register(mediaFileRoute, this.configurations.mediaFile);
        api.register(quizRoute, this.configurations.quiz);
        api.register(gameRoute, this.configurations.game);
        api.register(soundRoute, this.configurations.sound);
    }

    private formatDateNow() {
        const date = this.configurations.server.clock.now();
        const hh = date.getHours().toString().padStart(2, '0');
        const mm = date.getMinutes().toString().padStart(2, '0');
        const ss = date.getSeconds().toString().padStart(2, '0');
        const time = `${hh}:${mm}:${ss}`;
        return time;
    }

    private formatMessageWithIpAndPort() {
        const address = firstExternalIpv4(this.configurations.server.network);
        if (address === undefined) return `⚠️ No network interface found, listening on https://localhost:${this.configurations.server.port}`;

        return `📡 Listening on https://${address}:${this.configurations.server.port}`;
    }
}
