import { createServer } from "node:net";
import Database from "better-sqlite3";
import { FastifyInstance } from "fastify";
import { vi } from "vitest";
import { ClientOptions, WebSocket } from "ws";
import authenticationMiddleware, { readerAuthenticationMiddleware } from "../authentication/authentication-middleware";
import { ParticipantResolver } from "../authentication/participant-resolver.interface";
import { Clock } from "../common/clock.interface";
import { Scheduler } from "../common/scheduler.interface";
import { UuidGenerator } from "../common/uuid-generator.interface";
import { BuzzerUsernames } from "../games/buzzer-usernames.interface";
import { ConnectionRegistryConnectedBuzzers } from "../games/connection-registry-connected-buzzers";
import { ConnectionRegistryGameStartAnnouncer } from "../games/connection-registry-game-start-announcer";
import { DefaultGamePilot } from "../games/default-game-pilot";
import { DefaultGameService } from "../games/default-game-service";
import { QuizRepositoryExistenceChecker } from "../games/quiz-repository-existence-checker";
import { QuizRepositoryQuizSummaries } from "../games/quiz-repository-quiz-summaries";
import { RepositoryQuizQuestions } from "../games/repository-quiz-questions";
import { SqliteGameRepository } from "../games/sqlite-game-repository";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import rateLimitMiddleware from "../infrastructure/rate-limit-middleware";
import { MediaFileRouteConfiguration } from "../questions/media-file-route-configuration.interface";
import { QuestionRouteConfiguration } from "../questions/question-route-configuration.interface";
import { SqliteQuestionRepository } from "../questions/sqlite-question-repository";
import { SqliteQuizRepository } from "../quizzes/sqlite-quiz-repository";
import { QuizServer } from "../quiz-server";
import { SoundRouteConfiguration } from "../sounds/sound-route-configuration.interface";
import { SoundRepositoryJinglePaths } from "../sounds/sound-repository-jingle-paths";
import { SqliteSoundRepository } from "../sounds/sqlite-sound-repository";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "../websocket/connection-registry";
import { rawDataToString } from "../websocket/raw-data-to-string";
import { WsConnectionPolicy } from "../websocket/ws-connection-policy";
import { SystemSounds } from "../websocket/system-sounds";
import { WsEventReporter } from "../websocket/ws-event-reporter.interface";
import { routesProtectedBy } from "./routes-protected-by";

export interface HubMessage {
    type: string;
    [key: string]: unknown;
}

export interface HubClient {
    socket: WebSocket;
    inbox: HubMessage[];
}

export interface HubParts {
    database: Database.Database;
    port: number;
    registry: ConnectionRegistry;
    clock: Clock;
    scheduler: Scheduler;
    uuids: UuidGenerator;
    // The roles of the tokens that the hub accepts; any token that holds a role of its own is a buzzer's.
    roles: Record<string, UserRole>;
    participantResolver: ParticipantResolver;
    buzzerUsernames: BuzzerUsernames;
    // The most buzzers that the hub keeps connected; 10 when it is not given.
    maxConnections?: number;
    // What the routes of the questions need besides the protection of the admin: they have no service when it is not given.
    questionRoute?: Partial<Pick<QuestionRouteConfiguration, "questionService" | "mediaService" | "uuidValidator">>;
    // What the route of the media files of the questions needs besides the protection: it has no files when it is not given.
    mediaFileRoute?: Partial<Pick<MediaFileRouteConfiguration, "mediaFiles" | "uuidValidator">>;
    // What the routes of the jingles need besides the protection of the admin: they have no service when it is not given.
    soundRoute?: Partial<Pick<SoundRouteConfiguration, "soundService" | "soundFiles" | "uuidValidator">>;
    // The requests of a minute that the hub accepts from one address; no limit when it is not given.
    maxRequestsPerMinute?: number;
}

export function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const probe = createServer();
        probe.once("error", reject);
        probe.listen(0, () => {
            const { port: free } = probe.address() as { port: number };
            probe.close(() => resolve(free));
        });
    });
}

function limitOf(maxRequestsPerMinute: number | undefined): (app: FastifyInstance) => Promise<void> {
    return maxRequestsPerMinute === undefined ? async () => { } : async (app) => { await rateLimitMiddleware(app, { maxRequestsPerMinute }); };
}

// The real routes, the real service, the real pilot and the real repositories of the database; the clock, the scheduler and the users are the parts that are given.
export function buildHub(parts: HubParts): QuizServer {
    const { database, port, registry, clock, scheduler, uuids, roles } = parts;
    const gameRepository = new SqliteGameRepository(database);
    const connectedBuzzers = new ConnectionRegistryConnectedBuzzers(registry);
    const pilot = new DefaultGamePilot(clock, gameRepository, new RepositoryQuizQuestions(new SqliteQuizRepository(database), new SqliteQuestionRepository(database)), connectedBuzzers, uuids, parts.buzzerUsernames);
    const adminProtection = {
        tokenValidator: { validateToken: (token: string) => token in roles, inspectToken: () => ({ valid: true, reason: "valid" }) },
        tokenDecoder: { decode: (token: string) => ({ role: roles[token] ?? UserRole.PLAYER }) },
        middleware: authenticationMiddleware
    };
    const wsEventReporter = Object.fromEntries(["connected", "tokenExpired", "invalidToken", "authenticationTimeout", "serverFull", "internalError", "heartbeatTimeout", "tokenExpiringSoon", "tokenRefreshed", "connectionExpired", "authenticated", "disconnected",
        "rateLimited", "messageIgnored", "answerIgnored", "buzzIgnored", "buzzReceived", "scoresSaved", "intermediateRankingRequested", "systemSoundSent", "systemSoundNoTargets", "systemSoundSendFailed", "systemSoundTargetNotConnected", "questionMediaSent", "soundPlayed", "soundNoTargets", "soundTargetNotConnected", "soundSendFailed"].map(name => [name, vi.fn()])) as unknown as WsEventReporter;
    const systemSounds = new SystemSounds(registry, wsEventReporter);
    return new QuizServer({
        ...routesProtectedBy(adminProtection),
        server: { clock, network: { networkInterfaces: () => ({}) }, uptime: { seconds: () => 0 }, version: "test", port, rateLimitMiddleware: limitOf(parts.maxRequestsPerMinute) },
        ws: {
            registry, gamePilot: pilot, tokenValidator: adminProtection.tokenValidator, scheduler, subjectExtractor: { extract: token => token },
            participantResolver: parts.participantResolver, expirationExtractor: { extract: () => Date.now() / 1000 + 3600 },
            clock, wsEventReporter, wsConnectionPolicy: new WsConnectionPolicy(), maxConnections: parts.maxConnections ?? 10, mediaBaseUrl: '',
            jinglePaths: new SoundRepositoryJinglePaths(new SqliteSoundRepository(database)), uuidValidator: new UuidFormatValidator()
        },
        question: { ...adminProtection, ...parts.questionRoute } as unknown as QuestionRouteConfiguration,
        mediaFile: { ...adminProtection, middleware: readerAuthenticationMiddleware, ...parts.mediaFileRoute } as unknown as MediaFileRouteConfiguration,
        game: {
            ...adminProtection,
            gameService: new DefaultGameService(clock, uuids, gameRepository, new QuizRepositoryExistenceChecker(new SqliteQuizRepository(database)), new UuidFormatValidator(), connectedBuzzers, pilot,
                new QuizRepositoryQuizSummaries(new SqliteQuizRepository(database)), new ConnectionRegistryGameStartAnnouncer(registry, systemSounds)),
            uuidValidator: new UuidFormatValidator()
        },
        sound: { ...adminProtection, readerMiddleware: readerAuthenticationMiddleware, ...parts.soundRoute } as unknown as SoundRouteConfiguration
    });
}

// A client that authenticates with the token and keeps what it receives; it is added to the clients, which the test closes. It resolves on auth_success.
export function connectClient(port: number, clients: HubClient[], token: string, options?: ClientOptions): Promise<HubClient> {
    return new Promise((resolve, reject) => {
        const socket = new WebSocket(`ws://localhost:${port}/ws`, options);
        const client: HubClient = { socket, inbox: [] };
        clients.push(client);
        socket.on("message", data => client.inbox.push(JSON.parse(rawDataToString(data)) as HubMessage));
        socket.once("open", () => socket.send(JSON.stringify({ type: "auth", token })));
        socket.once("message", () => resolve(client));
        socket.once("error", reject);
    });
}

// The clients are closed, then the hub is stopped and its database closed.
export async function stopHub(clients: HubClient[], server: QuizServer, database: Database.Database): Promise<void> {
    clients.forEach(client => client.socket.close());
    await server.stop();
    database.close();
}
