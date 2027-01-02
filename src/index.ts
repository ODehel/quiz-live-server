import 'dotenv/config';
import pino from 'pino';
import { RetryingGamePilotRepository } from "./games/retrying-game-pilot-repository";
import { SystemPause } from "./infrastructure/system-pause";
import { JwtAuthenticationService } from "./authentication/jwt-authentication-service";
import { JwtGenerator } from "./authentication/jwt-generator";
import { BcryptHasher } from "./infrastructure/bcrypt-hasher";
import { SqliteTransaction } from "./infrastructure/sqlite-transaction";
import { checkDatabaseWritable } from "./infrastructure/check-database-writable";
import { SystemClock } from "./infrastructure/system-clock";
import { OsNetwork } from "./infrastructure/os-network";
import { ProcessUptime } from "./infrastructure/process-uptime";
import { readApplicationFiles } from "./infrastructure/read-application-files";
import { readPackageVersion } from "./infrastructure/read-package-version";
import { resolve } from 'node:path';
import { SqliteUserRepository } from "./users/sqlite-user-repository";
import { QuizServerConfiguration } from "./quiz-server-configuration.interface";
import { QuizServer } from "./quiz-server";
import { TokenRouteConfiguration } from './authentication/token-route-configuration.interface';
import { ThemeRouteConfiguration } from './themes/theme-route-configuration.interface';
import { DefaultThemeService } from './themes/default-theme-service';
import { Uuidv7Generator } from './infrastructure/uuidv7-generator';
import { SqliteThemeRepository } from './themes/sqlite-theme-repository';
import { UuidFormatValidator } from './infrastructure/uuid-format-validator';
import { JwtValidator } from './authentication/jwt-validator';
import authenticationMiddleware, { readerAuthenticationMiddleware } from './authentication/authentication-middleware';
import { ProcessEnvironment } from './common/process-environment';
import { JwtDecoder } from './authentication/jwt-decoder';
import rateLimitMiddleware from './infrastructure/rate-limit-middleware';
import { WsRouteConfiguration } from './websocket/ws-route-configuration.interface';
import { SystemScheduler } from './infrastructure/system-scheduler';
import { JwtSubjectExtractor } from './authentication/jwt-subject-extractor';
import { UserRepositoryParticipantResolver } from './authentication/user-repository-participant-resolver';
import { JwtExpirationExtractor } from './authentication/jwt-expiration-extractor';
import { GameRecovery } from './games/game-recovery';
import { PinoGameRecoveryReporter } from './games/pino-game-recovery-reporter';
import { PinoWsEventReporter } from './websocket/pino-ws-event-reporter';
import { SystemSounds } from './websocket/system-sounds';
import { createJournalLogger } from './common/journal-logger';
import { JournalCleanup } from './infrastructure/journal-cleanup';
import { JournalDestination } from './infrastructure/journal-destination';
import { WsConnectionPolicy } from './websocket/ws-connection-policy';
import { ConnectionRegistry } from './websocket/connection-registry';
import { QuestionTimer } from './websocket/question-timer';
import { QuestionRouteConfiguration } from './questions/question-route-configuration.interface';
import { MediaFileRouteConfiguration } from './questions/media-file-route-configuration.interface';
import { DefaultQuestionService } from './questions/default-question-service';
import { ThemeRepositoryExistenceChecker } from './questions/theme-repository-existence-checker';
import { RepositoriesQuestionUsage } from './questions/repositories-question-usage';
import { SqliteQuestionRepository } from './questions/sqlite-question-repository';
import { DefaultMediaService } from './questions/default-media-service';
import { PinoMediaReporter } from './questions/pino-media-reporter';
import { DiskMediaStorage } from './infrastructure/disk-media-storage';
import { QuizRouteConfiguration } from './quizzes/quiz-route-configuration.interface';
import { DefaultQuizService } from './quizzes/default-quiz-service';
import { SqliteQuizRepository } from './quizzes/sqlite-quiz-repository';
import { QuestionRepositoryExistenceChecker } from './quizzes/question-repository-existence-checker';
import { DefaultGameResultsService } from './games/default-game-results-service';
import { GameRouteConfiguration } from './games/game-route-configuration.interface';
import { DefaultGameService } from './games/default-game-service';
import { QuizPurgingGameRemoval } from './games/quiz-purging-game-removal';
import { SqliteGameRepository } from './games/sqlite-game-repository';
import { QuizRepositoryExistenceChecker } from './games/quiz-repository-existence-checker';
import { ConnectionRegistryConnectedBuzzers } from './games/connection-registry-connected-buzzers';
import { ConnectionRegistryGameStartAnnouncer } from './games/connection-registry-game-start-announcer';
import { ConnectionRegistryGameAbandonmentAnnouncer } from './games/connection-registry-game-abandonment-announcer';
import { ConnectionRegistryGameCompletionAnnouncer } from './games/connection-registry-game-completion-announcer';
import { QuizRepositoryQuizSummaries } from './games/quiz-repository-quiz-summaries';
import { DefaultGamePilot } from './games/default-game-pilot';
import { UserRepositoryBuzzerUsernames } from './games/user-repository-buzzer-usernames';
import { RepositoryQuizQuestions } from './games/repository-quiz-questions';
import { SoundRouteConfiguration } from './sounds/sound-route-configuration.interface';
import { DefaultSoundService } from './sounds/default-sound-service';
import { SqliteSoundRepository } from './sounds/sqlite-sound-repository';
import { PinoSoundReporter } from './sounds/pino-sound-reporter';
import { SoundRepositoryJinglePaths } from './sounds/sound-repository-jingle-paths';
import Database from 'better-sqlite3';
import { FastifyBaseLogger } from 'fastify';
import { JwtSettings, readJwtSettings } from './authentication/jwt-settings';
import { readDiscoveryPort, readPort } from './common/read-port';
import { answerToDiscovery } from './common/discovery-answer';
import { DiskHubCertificate } from './infrastructure/disk-hub-certificate';
import { selfSignedCertificate } from './infrastructure/selfsigned-certificate';
import { UdpDiscoveryResponder } from './infrastructure/udp-discovery-responder';
import { readMaxRequestsPerMinute } from './common/read-max-requests-per-minute';
import { readMaxWsConnectionsPerMinute } from './common/read-max-ws-connections-per-minute';
import { readServerBaseUrl } from './common/read-server-base-url';

function exitWithStartupFailure(error: unknown): never {
    console.error("Server starting failed: " + (error instanceof Error ? error.message : String(error)));
    process.exit(1);
}

// Every check and every use of the database happens here, in the order of US-003/CA-21 (JWT_*, PORT, MAX_REQUESTS_PER_MINUTE, MAX_WS_CONNECTIONS_PER_MINUTE, DISCOVERY_PORT, APPLICATION_DIRECTORY (US-025/CA-7), the certificate (US-024/CA-16), SQLITE_DB_PATH, then the database),
// so that a single failure, whichever the step, leaves through exitWithStartupFailure. The first statement addressed to the database
// is the creation of a table in a repository constructor: an error of a file that is not a SQLite database comes from there.
async function createServer(): Promise<{ server: QuizServer, reportRecovery: () => void, logger: FastifyBaseLogger, version: string, port: number }> {
    const jwtSettings: JwtSettings = readJwtSettings(process.env);
    const port: number = readPort(process.env);
    const maxRequestsPerMinute: number = readMaxRequestsPerMinute(process.env);
    const maxWsConnectionsPerMinute: number = readMaxWsConnectionsPerMinute(process.env);
    const discoveryPort: number = readDiscoveryPort(process.env);
    const application = readApplicationFiles(process.env.APPLICATION_DIRECTORY);
    const network = new OsNetwork();
    // Read again at each send: the box can change the address of the hub without a restart.
    const mediaBaseUrl = (): string => readServerBaseUrl(process.env, port, network);
    const clock = new SystemClock();
    // The only logger of the hub (US-022 CA-5): every reporter and Fastify write through it, to the console and to the file of this start (CA-11), which is opened below.
    const journal = new JournalDestination(clock, pino.destination({ dest: 1, sync: true }));
    const logger = createJournalLogger(clock, journal);
    // A file that cannot be opened or written leaves the console and the game as they are (CA-14): the journal says so once, on the console only.
    journal.onFailure(cause => logger.error({ event: "LOGS_FILE_ERROR", error: cause }));
    // Made on the first start, in the working directory of the hub like the database and the uploads, then reused (US-024/CA-1 and CA-2).
    const certificate = await new DiskHubCertificate(resolve('tls'), () => selfSignedCertificate(clock)).read();
    const processEnvironment: ProcessEnvironment = new ProcessEnvironment();
    const database = new Database(processEnvironment.sqliteDbPath);
    const userRepository = new SqliteUserRepository(database);
    const themeRepository = new SqliteThemeRepository(database);
    const questionRepository = new SqliteQuestionRepository(database);
    const quizRepository = new SqliteQuizRepository(database);
    const gameRepository = new SqliteGameRepository(database);
    // The jingles are read by the WebSocket route and by the routes of the jingles in the same table.
    const soundRepository = new SqliteSoundRepository(database);
    // Every table is there, and creating a table that already exists writes nothing: a hub that cannot write its database refuses to start here (US-001 CA-9).
    checkDatabaseWritable(database);
    // Opened once every check has passed, so that a start that they refuse leaves no file (US-022 CA-11); `logs` is in the working directory like `uploads` and `tls` (CA-12).
    journal.open(resolve('logs'));
    // The journals of more than 30 days go before the hub listens, once the file of this start is open so that the line of the cleanup is in it (US-022 CA-13, CA-29 to CA-31).
    new JournalCleanup(clock, {
        done: deletedCount => logger.info({ event: "LOGS_CLEANUP_DONE", deleted_count: deletedCount }),
        failed: (file, error) => logger.warn({ event: "LOGS_CLEANUP_FILE_ERROR", file, error })
    }).run(resolve('logs'));
    const registry = new ConnectionRegistry(clock);
    const connectedBuzzers = new ConnectionRegistryConnectedBuzzers(registry);
    const wsEventReporter = new PinoWsEventReporter(logger);
    const systemSounds = new SystemSounds(registry, wsEventReporter);

    const version = readPackageVersion(resolve(__dirname, '..', 'package.json'), logger);
    const quizServerConfiguration: QuizServerConfiguration = {
        clock: clock,
        network,
        uptime: new ProcessUptime(),
        version,
        port: port,
        certificate,
        rateLimitMiddleware: async (app) => { await rateLimitMiddleware(app, { maxRequestsPerMinute }) },
        discovery: new UdpDiscoveryResponder(discoveryPort, datagram => answerToDiscovery(datagram, port)),
        requestIds: new Uuidv7Generator(),
        logger
    };

    const hasher = new BcryptHasher();
    const tokenRouteConfiguration: TokenRouteConfiguration = {
        authenticationService: new JwtAuthenticationService(userRepository, hasher),
        tokenGenerator: new JwtGenerator(jwtSettings.secret, jwtSettings.expiration)
    };
    const adminProtection = {
        tokenValidator: new JwtValidator(jwtSettings.secret),
        tokenDecoder: new JwtDecoder(),
        middleware: authenticationMiddleware
    };
    const themeRouteConfiguration: ThemeRouteConfiguration = {
        ...adminProtection,
        themeService: new DefaultThemeService(clock, new Uuidv7Generator(), themeRepository),
        uuidValidator: new UuidFormatValidator()
    };
    // The questions of a quiz, as the pilot plays them and as the recovery of a game reads whether one follows.
    const quizQuestions = new RepositoryQuizQuestions(quizRepository, questionRepository);
    // The usernames of the buzzers, as the pilot and the announcer of a game completed by force name them.
    const buzzerUsernames = new UserRepositoryBuzzerUsernames(userRepository);
    // One pilot for the whole hub: the WebSocket route drives it, and the deletion of a game has it forget the question.
    const gamePilot = new DefaultGamePilot(clock, new RetryingGamePilotRepository(gameRepository, new SystemPause()), quizQuestions, connectedBuzzers, new Uuidv7Generator(), buzzerUsernames);
    // The timer of the question open now: the route drives it, and the deletion of a game cancels it.
    const questionTimer = new QuestionTimer();
    const wsRouteConfiguration: WsRouteConfiguration = {
        registry,
        gamePilot,
        tokenValidator: new JwtValidator(jwtSettings.secret),
        scheduler: new SystemScheduler(),
        subjectExtractor: new JwtSubjectExtractor(),
        tokenDecoder: adminProtection.tokenDecoder,
        participantResolver: new UserRepositoryParticipantResolver(userRepository),
        expirationExtractor: new JwtExpirationExtractor(),
        clock: clock,
        wsEventReporter,
        wsConnectionPolicy: new WsConnectionPolicy(maxWsConnectionsPerMinute),
        maxConnections: 10,
        mediaBaseUrl,
        jinglePaths: new SoundRepositoryJinglePaths(soundRepository),
        uuidValidator: new UuidFormatValidator(),
        questionTimer,
        messageIds: new Uuidv7Generator()
    };
    // The directory of the uploads is created here, at startup, relative to the working directory of the hub like the database; its files are served from it.
    const mediaStorage = new DiskMediaStorage(resolve('uploads', 'questions'));
    // The media service removes the files of a deleted question too (decision #207).
    const mediaService = new DefaultMediaService(clock, questionRepository, mediaStorage, new PinoMediaReporter(logger), gameRepository);
    const questionRouteConfiguration: QuestionRouteConfiguration = {
        ...adminProtection,
        questionService: new DefaultQuestionService(clock, new Uuidv7Generator(), questionRepository, new ThemeRepositoryExistenceChecker(themeRepository), new UuidFormatValidator(), new RepositoriesQuestionUsage(quizRepository, gameRepository), mediaService),
        mediaService,
        uuidValidator: new UuidFormatValidator()
    };
    const mediaFileRouteConfiguration: MediaFileRouteConfiguration = {
        tokenValidator: adminProtection.tokenValidator,
        tokenDecoder: adminProtection.tokenDecoder,
        mediaFiles: mediaStorage,
        readerMiddleware: readerAuthenticationMiddleware,
        uuidValidator: new UuidFormatValidator()
    };
    const quizRouteConfiguration: QuizRouteConfiguration = {
        ...adminProtection,
        uuidValidator: new UuidFormatValidator(),
        quizService: new DefaultQuizService(clock, new Uuidv7Generator(), quizRepository, new QuestionRepositoryExistenceChecker(questionRepository), new UuidFormatValidator(), gameRepository, new SqliteTransaction(database))
    };
    const gameUuidValidator = new UuidFormatValidator();
    const gameRouteConfiguration: GameRouteConfiguration = {
        ...adminProtection,
        gameService: new DefaultGameService(clock, new Uuidv7Generator(), gameRepository, new QuizRepositoryExistenceChecker(quizRepository), gameUuidValidator, connectedBuzzers, gamePilot,
            new QuizRepositoryQuizSummaries(quizRepository), new ConnectionRegistryGameStartAnnouncer(registry, systemSounds), new ConnectionRegistryGameAbandonmentAnnouncer(registry, questionTimer), new ConnectionRegistryGameCompletionAnnouncer(registry, gameRepository, buzzerUsernames),
            new QuizPurgingGameRemoval(new SqliteTransaction(database), gameRepository, quizRepository)),
        gameResultsService: new DefaultGameResultsService(gameRepository, gameRepository, quizRepository, gameUuidValidator),
        uuidValidator: gameUuidValidator
    };
    // The jingles have their own directory of the uploads, created at startup beside the one of the questions (US-017); its files are served from it.
    const soundStorage = new DiskMediaStorage(resolve('uploads', 'sounds'));
    const soundRouteConfiguration: SoundRouteConfiguration = {
        ...adminProtection,
        soundService: new DefaultSoundService(clock, new Uuidv7Generator(), soundRepository, soundStorage, new PinoSoundReporter(logger)),
        soundFiles: soundStorage,
        readerMiddleware: readerAuthenticationMiddleware,
        uuidValidator: new UuidFormatValidator()
    };
    // The game that a stop left in a question is reopened here, before the server is built and listens (US-019 CA-8); its journal waits for the hub to listen.
    const reportRecovery = new GameRecovery(clock, gameRepository, quizQuestions, new PinoGameRecoveryReporter(logger)).run();
    const server = new QuizServer({
        server: quizServerConfiguration, token: tokenRouteConfiguration, theme: themeRouteConfiguration, ws: wsRouteConfiguration,
        question: questionRouteConfiguration, mediaFile: mediaFileRouteConfiguration, quiz: quizRouteConfiguration, game: gameRouteConfiguration, sound: soundRouteConfiguration,
        certificate: { ...adminProtection, fingerprint: certificate.fingerprint }, application
    });
    return { server, reportRecovery, logger, version, port };
}

async function startHub(): Promise<void> {
    const { server, reportRecovery, logger, version, port } = await createServer();
    // An error that nothing catches is written before the hub stops as it does without this (US-022 CA-35): the monitor changes neither the stack shown nor the exit code.
    process.on('uncaughtExceptionMonitor', error => logger.error({ event: "HUB_CRASHED", err: error }));
    await server.start();
    logger.info({ event: "HUB_STARTED", version, port });
    reportRecovery();
}

startHub().catch(exitWithStartupFailure);
