import { Pause } from "../common/pause.interface";
import { RetryingGamePilotRepository } from "../games/retrying-game-pilot-repository";
import Database from "better-sqlite3";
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
import { ConnectionRegistryGameAbandonmentAnnouncer } from "../games/connection-registry-game-abandonment-announcer";
import { ConnectionRegistryGameCompletionAnnouncer } from "../games/connection-registry-game-completion-announcer";
import { DefaultGamePilot } from "../games/default-game-pilot";
import { DefaultGameResultsService } from "../games/default-game-results-service";
import { DefaultGameService } from "../games/default-game-service";
import { QuizRepositoryExistenceChecker } from "../games/quiz-repository-existence-checker";
import { QuizRepositoryQuizSummaries } from "../games/quiz-repository-quiz-summaries";
import { RepositoryQuizQuestions } from "../games/repository-quiz-questions";
import { SqliteGameRepository } from "../games/sqlite-game-repository";
import { Uuidv7Generator } from "../infrastructure/uuidv7-generator";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { MediaFileRouteConfiguration } from "../questions/media-file-route-configuration.interface";
import { QuestionRouteConfiguration } from "../questions/question-route-configuration.interface";
import { SqliteQuestionRepository } from "../questions/sqlite-question-repository";
import { SqliteQuizRepository } from "../quizzes/sqlite-quiz-repository";
import { QuizServer } from "../quiz-server";
import { QuizServerConfiguration } from "../quiz-server-configuration.interface";
import { SoundRouteConfiguration } from "../sounds/sound-route-configuration.interface";
import { SoundRepositoryJinglePaths } from "../sounds/sound-repository-jingle-paths";
import { SqliteSoundRepository } from "../sounds/sqlite-sound-repository";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "../websocket/connection-registry";
import { QuestionTimer } from "../websocket/question-timer";
import { rawDataToString } from "../websocket/raw-data-to-string";
import { WsConnectionPolicy } from "../websocket/ws-connection-policy";
import { SystemSounds } from "../websocket/system-sounds";
import { WsEventReporter } from "../websocket/ws-event-reporter.interface";
import { routesProtectedBy } from "./routes-protected-by";
import { rateLimitedTo, serverConfiguration } from "./server-configuration";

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
    // What the hub waits with between two attempts of a write; it does not wait when it is not given.
    pause?: Pause;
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
    // What the hub puts before the path of a media file or of a jingle that it sends to the clients; none when it is not given.
    mediaBaseUrl?: string;
    // How the hub judges a token that a client sends over the WebSocket; every token is valid when it is not given.
    inspectToken?: (token: string) => { valid: boolean, reason: string };
    // Where the events of the WebSocket are reported; each one is a spy that reports nothing when it is not given.
    wsEventReporter?: WsEventReporter;
    // The correlation id given to each message received; real UUIDv7, apart from the ids of the games, when it is not given.
    messageIds?: UuidGenerator;
}

function limitOf(maxRequestsPerMinute: number | undefined): Partial<QuizServerConfiguration> {
    return maxRequestsPerMinute === undefined ? {} : { rateLimitMiddleware: rateLimitedTo(maxRequestsPerMinute) };
}

// The real routes, the real service, the real pilot and the real repositories of the database; the clock, the scheduler and the users are the parts that are given.
export function buildHub(parts: HubParts): QuizServer {
    const { database, port, registry, clock, scheduler, uuids, roles } = parts;
    const gameRepository = new SqliteGameRepository(database);
    const connectedBuzzers = new ConnectionRegistryConnectedBuzzers(registry);
    const pilot = new DefaultGamePilot(clock, new RetryingGamePilotRepository(gameRepository, parts.pause ?? { for: () => { } }), new RepositoryQuizQuestions(new SqliteQuizRepository(database), new SqliteQuestionRepository(database)), connectedBuzzers, uuids, parts.buzzerUsernames);
    const tokens = {
        tokenValidator: { validateToken: (token: string) => token in roles, inspectToken: parts.inspectToken ?? (() => ({ valid: true, reason: "valid" })) },
        tokenDecoder: { decode: (token: string) => ({ role: roles[token] ?? UserRole.PLAYER }) }
    };
    const adminProtection = { ...tokens, middleware: authenticationMiddleware };
    const wsEventReporter = parts.wsEventReporter ?? Object.fromEntries(["connected", "tokenExpired", "invalidToken", "authenticationTimeout", "serverFull", "internalError", "heartbeatTimeout", "tokenExpiringSoon", "tokenRefreshed", "connectionExpired", "authenticated", "disconnected", "sessionReplaced", "tokenRefreshFailed",
        "rateLimited", "messageIgnored", "answerIgnored", "buzzIgnored", "buzzReceived", "scoresSaved", "intermediateRankingRequested", "gameStateSyncSent", "gameResumedSent", "systemSoundSent", "systemSoundNoTargets", "systemSoundSendFailed", "systemSoundTargetNotConnected", "questionMediaSent", "soundPlayed", "soundNoTargets", "soundTargetNotConnected", "soundSendFailed", "broadcastSendFailed", "gameInError"].map(name => [name, vi.fn()])) as unknown as WsEventReporter;
    const systemSounds = new SystemSounds(registry, wsEventReporter);
    const questionTimer = new QuestionTimer();
    return new QuizServer({
        ...routesProtectedBy(adminProtection),
        server: serverConfiguration({ clock, port, ...limitOf(parts.maxRequestsPerMinute) }),
        ws: {
            registry, gamePilot: pilot, tokenValidator: adminProtection.tokenValidator, scheduler, subjectExtractor: { extract: token => token }, tokenDecoder: tokens.tokenDecoder,
            participantResolver: parts.participantResolver, expirationExtractor: { extract: () => clock.now().getTime() / 1000 + 3600 },
            clock, wsEventReporter, wsConnectionPolicy: new WsConnectionPolicy(15), maxConnections: parts.maxConnections ?? 10, mediaBaseUrl: () => parts.mediaBaseUrl ?? '',
            jinglePaths: new SoundRepositoryJinglePaths(new SqliteSoundRepository(database)), uuidValidator: new UuidFormatValidator(), questionTimer, messageIds: parts.messageIds ?? new Uuidv7Generator()
        },
        question: { ...adminProtection, ...parts.questionRoute } as unknown as QuestionRouteConfiguration,
        mediaFile: { ...tokens, readerMiddleware: readerAuthenticationMiddleware, ...parts.mediaFileRoute } as unknown as MediaFileRouteConfiguration,
        game: {
            ...adminProtection,
            gameService: new DefaultGameService(clock, uuids, gameRepository, new QuizRepositoryExistenceChecker(new SqliteQuizRepository(database)), new UuidFormatValidator(), connectedBuzzers, pilot,
                new QuizRepositoryQuizSummaries(new SqliteQuizRepository(database)), new ConnectionRegistryGameStartAnnouncer(registry, systemSounds), new ConnectionRegistryGameAbandonmentAnnouncer(registry, questionTimer), new ConnectionRegistryGameCompletionAnnouncer(registry, gameRepository, parts.buzzerUsernames), gameRepository),
            gameResultsService: new DefaultGameResultsService(gameRepository, gameRepository, new SqliteQuizRepository(database), new UuidFormatValidator()),
            uuidValidator: new UuidFormatValidator()
        },
        sound: { ...adminProtection, readerMiddleware: readerAuthenticationMiddleware, ...parts.soundRoute } as unknown as SoundRouteConfiguration
    });
}

// A client that authenticates with the token and keeps what it receives; it is added to the clients, which the test closes. It resolves on auth_success.
export function connectClient(port: number, clients: HubClient[], token: string, options?: ClientOptions): Promise<HubClient> {
    return authenticateWith(port, clients, { type: "auth", token }, options);
}

// The same client, which sends the authentication message given as it is.
export function authenticateWith(port: number, clients: HubClient[], auth: object, options?: ClientOptions): Promise<HubClient> {
    return new Promise((resolve, reject) => {
        const socket = new WebSocket(`wss://localhost:${port}/ws`, options);
        const client: HubClient = { socket, inbox: [] };
        clients.push(client);
        socket.on("message", data => client.inbox.push(JSON.parse(rawDataToString(data)) as HubMessage));
        socket.once("open", () => socket.send(JSON.stringify(auth)));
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
