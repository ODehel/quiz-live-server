import Fastify, { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import fastifyWebsocket from '@fastify/websocket';
import { QuizServerConfiguration } from './quiz-server-configuration.interface';
import healthRoute from './routes/health-route';
import wsRoute from './websocket/ws-route';
import tokenRoute from './authentication/token-route';
import themeRoute from './themes/theme-route';
import { TokenRouteConfiguration } from './authentication/token-route-configuration.interface';
import { ThemeRouteConfiguration } from './themes/theme-route-configuration.interface';
import { WsRouteConfiguration } from './websocket/ws-route-configuration.interface';
import { QuestionRouteConfiguration } from './questions/question-route-configuration.interface';
import questionRoute from './questions/question-route';
import mediaFileRoute from './questions/media-file-route';
import { QuizRouteConfiguration } from './quizzes/quiz-route-configuration.interface';
import quizRoute from './quizzes/quiz-route';
import { GameRouteConfiguration } from './games/game-route-configuration.interface';
import gameRoute from './games/game-route';
import notFoundRoute from './routes/not-found-route';
import { SoundRouteConfiguration } from './sounds/sound-route-configuration.interface';
import soundRoute from './sounds/sound-route';
import { RouteCatalog } from './routes/route-catalog';
import { firstExternalIpv4 } from './common/first-external-ipv4';

export class QuizServer {
    private app: FastifyInstance;
    private configuration: QuizServerConfiguration;
    private tokenRouteConfiguration: TokenRouteConfiguration;
    private themeRouteConfiguration: ThemeRouteConfiguration;
    private wsRouteConfiguration: WsRouteConfiguration;
    private questionRouteConfiguration: QuestionRouteConfiguration;
    private quizRouteConfiguration: QuizRouteConfiguration;
    private gameRouteConfiguration: GameRouteConfiguration;
    private soundRouteConfiguration: SoundRouteConfiguration;
    private routeCatalog: RouteCatalog = new RouteCatalog();

    constructor(configuration: QuizServerConfiguration,
        tokenRouteConfiguration: TokenRouteConfiguration,
        themeRouteConfiguration: ThemeRouteConfiguration,
        wsRouteConfiguration: WsRouteConfiguration,
        questionRouteConfiguration: QuestionRouteConfiguration,
        quizRouteConfiguration: QuizRouteConfiguration,
        gameRouteConfiguration: GameRouteConfiguration,
        soundRouteConfiguration: SoundRouteConfiguration) {
        this.app = Fastify({ logger: true, exposeHeadRoutes: false });
        this.configuration = configuration;
        this.tokenRouteConfiguration = tokenRouteConfiguration;
        this.themeRouteConfiguration = themeRouteConfiguration;
        this.wsRouteConfiguration = wsRouteConfiguration;
        this.questionRouteConfiguration = questionRouteConfiguration;
        this.quizRouteConfiguration = quizRouteConfiguration;
        this.gameRouteConfiguration = gameRouteConfiguration;
        this.soundRouteConfiguration = soundRouteConfiguration;
    }

    async start(): Promise<void> {
        this.registerRoutes();
        await this.app.listen({ port: this.configuration.port, host: '0.0.0.0' });
        console.log("🚀 Server started at " + this.formatDateNow());
        console.log(this.formatMessageWithIpAndPort());
    }

    async inject(options: InjectOptions | string): Promise<LightMyRequestResponse> {
        return await this.app.inject(options);
    }

    async stop(): Promise<void> {
        await this.app.close();
    }

    private registerRoutes() {
        this.app.addHook('onRoute', (routeOptions) => {
            if (routeOptions.url.startsWith('/api/v1/')) {
                [routeOptions.method].flat().forEach(method => this.routeCatalog.add(method, routeOptions.url));
            }
        });
        this.app.register(fastifyWebsocket);
        this.app.register(healthRoute, { clock: this.configuration.clock, uptime: this.configuration.uptime, version: this.configuration.version });
        this.app.register(wsRoute, this.wsRouteConfiguration);
        // /api/v1/health et /ws sont enregistrés avant le compteur : ils n'en héritent pas (#160 pour la santé, #96 (a) reste ouvert pour /ws).
        // Le compteur est posé avant tout autre plugin de l'API : son hook `onRequest` passe avant l'authentification, le rôle, le 405 et le 404.
        this.app.register(async (api) => {
            await this.configuration.rateLimitMiddleware(api);
            api.register(tokenRoute, this.tokenRouteConfiguration);
            this.registerResourceRoutes(api);
            api.register(notFoundRoute, { routeCatalog: this.routeCatalog, tokenValidator: this.themeRouteConfiguration.tokenValidator, tokenDecoder: this.themeRouteConfiguration.tokenDecoder, publicUrls: ['/api/v1/token', '/api/v1/health'] });
        });
    }

    // The routes of the resources, in the order of their registration: the one of the 405 and the 404 comes after them all.
    private registerResourceRoutes(api: FastifyInstance) {
        api.register(themeRoute, this.themeRouteConfiguration);
        api.register(questionRoute, this.questionRouteConfiguration);
        api.register(mediaFileRoute, this.questionRouteConfiguration);
        api.register(quizRoute, this.quizRouteConfiguration);
        api.register(gameRoute, this.gameRouteConfiguration);
        api.register(soundRoute, this.soundRouteConfiguration);
    }

    private formatDateNow() {
        const date = this.configuration.clock.now();
        const hh = date.getHours().toString().padStart(2, '0');
        const mm = date.getMinutes().toString().padStart(2, '0');
        const ss = date.getSeconds().toString().padStart(2, '0');
        const time = `${hh}:${mm}:${ss}`;
        return time;
    }

    private formatMessageWithIpAndPort() {
        const address = firstExternalIpv4(this.configuration.network);
        if (address === undefined) return `⚠️ No network interface found, listening on http://localhost:${this.configuration.port}`;

        return `📡 Listening on http://${address}:${this.configuration.port}`;
    }
}
