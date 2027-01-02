import { afterEach, beforeEach, describe, expect, inject, it, Mock, vi } from "vitest";
import { QuizServer } from "../quiz-server";
import { GameInErrorError } from "../games/game-in-error-error";
import { rawDataToString } from "./raw-data-to-string";
import { ThemeRouteConfiguration } from "../themes/theme-route-configuration.interface";
import { TokenRouteConfiguration } from "../authentication/token-route-configuration.interface";
import { Clock } from "../common/clock.interface";
import { Network } from "../common/network.interface";
import { Token } from "../authentication/token.interface";
import { TokenDecoder } from "../authentication/token-decoder.interface";
import { rateLimitedTo, serverConfiguration } from "../test-support/server-configuration";
import { startOnFreePort } from "../test-support/hub-on-free-port";
import { ProtectionMiddleware } from "../authentication/protection-middleware.interface";
import { TokenValidator } from "../authentication/token-validator.interface";
import { UuidValidator } from "../common/uuid-validator.interface";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { ThemeService } from "../themes/theme-service.interface";
import { UserRole } from "../users/user-role";
import { fromRoleLabel } from "../users/role-label";
import WebSocket from "ws";
import { WsRouteConfiguration } from "./ws-route-configuration.interface";
import { JinglePaths } from "./jingle-paths.interface";
import { Scheduler } from "../common/scheduler.interface";
import { SubjectExtractor } from "../authentication/subject-extractor.interface";
import { ParticipantResolver } from "../authentication/participant-resolver.interface";
import { TokenGenerator } from "../authentication/token-generator.interface";
import { AuthenticationService } from "../authentication/authentication-service.interface";
import { ExpirationExtractor } from "../authentication/expiration-extractor";
import { IgnoredMessageReason, WsEventReporter } from "./ws-event-reporter.interface";
import { WsConnectionPolicy } from "./ws-connection-policy";
import { ConnectionRegistry } from "./connection-registry";
import { QuestionTimer } from "./question-timer";
import { QuestionRouteConfiguration } from "../questions/question-route-configuration.interface";
import { QuestionService } from "../questions/question-service.interface";
import { QuizRouteConfiguration } from "../quizzes/quiz-route-configuration.interface";
import { GameRouteConfiguration } from "../games/game-route-configuration.interface";
import { SoundRouteConfiguration } from "../sounds/sound-route-configuration.interface";
import { readerAuthenticationMiddleware } from "../authentication/authentication-middleware";
import { MediaFileRouteConfiguration } from "../questions/media-file-route-configuration.interface";
import { buzzerSubOf } from "../games/buzzer-sub";
import { participantOrderOf } from "../games/participant-order";
import { gameIdOf } from "../games/game-id";
import { quizIdOf } from "../quizzes/quiz-id";
import { currentCorrelationId } from "../common/correlation-context";
import { AnswerIgnoredReason, GamePilot, GameState, ParticipantOutcome } from "../games/game-pilot.interface";

/** Runs `scenario` while recording every message that a ws socket sends, then says whether the first message of `type` went out before the first call of `report`. */
async function sentBeforeReported(type: string, report: Mock, scenario: () => Promise<unknown>): Promise<boolean> {
    const send = vi.spyOn(WebSocket.prototype, "send");
    try {
        await scenario();
        const sentAt = send.mock.calls.findIndex(([data]) => typeof data === "string" && (JSON.parse(data) as { type?: string }).type === type);
        expect(sentAt).toBeGreaterThanOrEqual(0);
        return (send.mock.invocationCallOrder[sentAt] as number) < (report.mock.invocationCallOrder[0] as number);
    } finally {
        send.mockRestore();
    }
}

describe("WebSocket", () => {
    let mockClock: Clock;
    let capturedCallback: () => void;
    let mockScheduler: Scheduler;
    let mockNetwork: Network;
    let port: number;
    let maxConnections: number;
    let mockAuthenticationService: AuthenticationService;
    let mockSubjectExtractor: SubjectExtractor;
    let mockParticipantResolver: ParticipantResolver;
    let mockExpirationExtractor: ExpirationExtractor;
    let mockTokenGenerator: TokenGenerator;
    let mockTokenDecoder: TokenDecoder;
    let mockThemeService: ThemeService;
    let mockQuestionService: QuestionService;
    let mockUuidValidator: UuidValidator;
    let mockTokenValidator: TokenValidator;
    let mockWsEventReporter: Pick<WsEventReporter, 'connected' | 'tokenExpired' | 'invalidToken' | 'authenticationTimeout' | 'serverFull' | 'heartbeatTimeout' | 'tokenExpiringSoon' | 'tokenRefreshed' | 'connectionExpired' | 'authenticated' | 'disconnected' | 'sessionReplaced' | 'tokenRefreshFailed' | 'internalError' | 'rateLimited' | 'messageIgnored' | 'answerIgnored' | 'buzzIgnored' | 'buzzReceived' | 'scoresSaved' | 'intermediateRankingRequested' | 'gameStateSyncSent' | 'gameResumedSent' | 'systemSoundSent' | 'systemSoundNoTargets' | 'systemSoundSendFailed' | 'systemSoundTargetNotConnected' | 'questionMediaSent' | 'soundPlayed' | 'soundNoTargets' | 'soundTargetNotConnected' | 'soundSendFailed' | 'broadcastSendFailed' | 'gameInError'>;
    const mockMiddleware: ProtectionMiddleware = async () => { };
    let mockTokenRouteConfiguration: TokenRouteConfiguration;
    let mockThemeRouteConfiguration: ThemeRouteConfiguration;
    let mockWsRouteConfiguration: WsRouteConfiguration;
    let registry: ConnectionRegistry;
    let gamePilot: GamePilot;
    let jinglePaths: { pathOf: Mock<JinglePaths["pathOf"]> };
    // What the hub announces as its address at this moment: the box may change it while the hub runs.
    let mediaBaseUrlNow: string;
    let mockQuestionRouteConfiguration: QuestionRouteConfiguration;
    let server: QuizServer;

    beforeEach(async () => {
        mockClock = {
            now: () => new Date('2026-04-02T14:32:07')
        };
        mockNetwork = {
            networkInterfaces: () => ({
                'eth0': [
                    { address: '192.168.1.42', netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: '192.168.1.42/24' }
                ]
            })
        };
        maxConnections = 5;
        mockScheduler = {
            // capturedCallback is the callback of the authentication delay: the timers of a heartbeat or of a question are read through the calls of the mock.
            schedule: vi.fn((callback: () => void, delayMs: number) => {
                if (delayMs !== AUTH_TIMEOUT_MS) {
                    return { cancel: () => { } };
                }
                capturedCallback = callback;
                return { cancel: () => { capturedCallback = () => { }; } };
            })
        };
        mockAuthenticationService = {
            authenticate: vi.fn().mockResolvedValue({ id: 'user-id', username: 'User Name', password: 'user-password', role: 'PLAYER' })
        };
        mockSubjectExtractor = {
            extract: vi.fn()
        };
        mockParticipantResolver = {
            resolve: vi.fn()
        };
        mockExpirationExtractor = {
            extract: vi.fn().mockReturnValue(FROZEN_NOW_SECONDS + TOKEN_LIFETIME_SECONDS)
        };
        mockTokenGenerator = {
            generateToken: () => {
                return { token: 'generated-token' } as Token;
            }
        };
        mockTokenDecoder = {
            decode: vi.fn().mockReturnValue({ role: UserRole.PLAYER })
        };
        mockWsEventReporter = {
            connected: vi.fn(),
            tokenExpired: vi.fn(),
            invalidToken: vi.fn(),
            authenticationTimeout: vi.fn(),
            serverFull: vi.fn(),
            heartbeatTimeout: vi.fn(),
            tokenExpiringSoon: vi.fn(),
            tokenRefreshed: vi.fn(),
            connectionExpired: vi.fn(),
            internalError: vi.fn(),
            authenticated: vi.fn(),
            disconnected: vi.fn(),
            sessionReplaced: vi.fn(),
            tokenRefreshFailed: vi.fn(),
            rateLimited: vi.fn(),
            messageIgnored: vi.fn(),
            answerIgnored: vi.fn(),
            buzzIgnored: vi.fn(),
            buzzReceived: vi.fn(),
            scoresSaved: vi.fn(),
            intermediateRankingRequested: vi.fn(),
            gameStateSyncSent: vi.fn(),
            gameResumedSent: vi.fn(),
            systemSoundSent: vi.fn(),
            systemSoundNoTargets: vi.fn(),
            systemSoundSendFailed: vi.fn(),
            systemSoundTargetNotConnected: vi.fn(),
            questionMediaSent: vi.fn(),
            soundPlayed: vi.fn(),
            soundNoTargets: vi.fn(),
            soundTargetNotConnected: vi.fn(),
            soundSendFailed: vi.fn(),
            broadcastSendFailed: vi.fn(),
            gameInError: vi.fn()
        }
        mockThemeService = {
            createTheme: vi.fn(),
            deleteTheme: vi.fn(),
            getAll: vi.fn(),
            getById: vi.fn(),
            updateTheme: vi.fn()
        };
        mockQuestionService = {
            createQuestion: vi.fn(),
            getQuestionById: vi.fn(),
            getAll: vi.fn(),
            updateQuestion: vi.fn(),
            patchQuestion: vi.fn(),
            deleteQuestion: vi.fn()
        };
        mockUuidValidator = {
            validate: vi.fn()
        };
        mockTokenValidator = {
            validateToken: vi.fn(),
            inspectToken: vi.fn()
        };
        mockTokenRouteConfiguration = {
            authenticationService: mockAuthenticationService,
            tokenGenerator: mockTokenGenerator
        };
        mockThemeRouteConfiguration = {
            themeService: mockThemeService,
            uuidValidator: mockUuidValidator,
            tokenValidator: mockTokenValidator,
            tokenDecoder: mockTokenDecoder,
            middleware: mockMiddleware
        };
        registry = new ConnectionRegistry(mockClock);
        gamePilot = { gameState: vi.fn(), adminGameState: vi.fn(), resumptionOf: vi.fn(), replayOf: vi.fn().mockReturnValue([]), completionReplay: vi.fn(), announceTitle: vi.fn(), revealChoices: vi.fn(), recordAnswer: vi.fn(), buzz: vi.fn(), invalidateAnswer: vi.fn().mockReturnValue({ kind: "invalid_state" }), validateAnswer: vi.fn(), closeExpiredSpeedQuestion: vi.fn(), expireQuestion: vi.fn().mockReturnValue(true), announceAllAnswered: vi.fn(), correctQuestion: vi.fn(), moveToNextQuestion: vi.fn(), intermediateRanking: vi.fn(), announceMedia: vi.fn(), mediaToReplay: vi.fn(), secondsLeft: vi.fn() };
        mediaBaseUrlNow = MEDIA_BASE_URL;
        jinglePaths = { pathOf: vi.fn() };
        mockWsRouteConfiguration = {
            registry,
            gamePilot,
            tokenValidator: mockTokenValidator,
            scheduler: mockScheduler,
            subjectExtractor: mockSubjectExtractor,
            tokenDecoder: mockTokenDecoder,
            participantResolver: mockParticipantResolver,
            expirationExtractor: mockExpirationExtractor,
            clock: mockClock,
            wsEventReporter: mockWsEventReporter,
            wsConnectionPolicy: new WsConnectionPolicy(15),
            maxConnections: maxConnections,
            mediaBaseUrl: () => mediaBaseUrlNow,
            jinglePaths,
            uuidValidator: new UuidFormatValidator(),
            questionTimer: new QuestionTimer(),
            messageIds: { generate: vi.fn().mockReturnValueOnce("first-message").mockReturnValue("later-message") }
        };
        mockQuestionRouteConfiguration = {
            uuidValidator: new UuidFormatValidator(),
            tokenValidator: mockTokenValidator,
            tokenDecoder: mockTokenDecoder,
            questionService: mockQuestionService,
            mediaService: { upload: vi.fn(), remove: vi.fn() },
            middleware: mockMiddleware
        };
        const mockQuizRouteConfiguration: QuizRouteConfiguration = {
            quizService: { createQuiz: vi.fn(), updateQuiz: vi.fn(), deleteQuiz: vi.fn(), getQuizById: vi.fn(), getAll: vi.fn() },
            uuidValidator: new UuidFormatValidator(),
            tokenValidator: mockTokenValidator,
            tokenDecoder: mockTokenDecoder,
            middleware: mockMiddleware
        };
        const mockGameRouteConfiguration: GameRouteConfiguration = {
            gameService: { createGame: vi.fn(), getGameById: vi.fn(), startGame: vi.fn(), updateGame: vi.fn(), patchGame: vi.fn(), deleteGame: vi.fn(), getAll: vi.fn() },
            gameResultsService: { getResults: vi.fn() },
            uuidValidator: new UuidFormatValidator(),
            tokenValidator: mockTokenValidator,
            tokenDecoder: mockTokenDecoder,
            middleware: mockMiddleware
        };
        const mockSoundRouteConfiguration: SoundRouteConfiguration = {
            soundService: { upload: vi.fn(), getAll: vi.fn(), getById: vi.fn(), remove: vi.fn() },
            soundFiles: { read: vi.fn() },
            readerMiddleware: readerAuthenticationMiddleware,
            uuidValidator: new UuidFormatValidator(),
            tokenValidator: mockTokenValidator,
            tokenDecoder: mockTokenDecoder,
            middleware: mockMiddleware
        };
        const mockMediaFileRouteConfiguration: MediaFileRouteConfiguration = {
            mediaFiles: { read: vi.fn() },
            uuidValidator: new UuidFormatValidator(),
            tokenValidator: mockTokenValidator,
            tokenDecoder: mockTokenDecoder,
            readerMiddleware: readerAuthenticationMiddleware
        };
        ({ server, port } = await startOnFreePort(free => new QuizServer({
            server: serverConfiguration({ clock: mockClock, network: mockNetwork, port: free, rateLimitMiddleware: rateLimitedTo(1000) }), token: mockTokenRouteConfiguration, theme: mockThemeRouteConfiguration, ws: mockWsRouteConfiguration,
            question: mockQuestionRouteConfiguration, mediaFile: mockMediaFileRouteConfiguration, quiz: mockQuizRouteConfiguration, game: mockGameRouteConfiguration, sound: mockSoundRouteConfiguration,
            certificate: { fingerprint: inject("hubCertificate").fingerprint, tokenValidator: mockTokenValidator, tokenDecoder: mockTokenDecoder, middleware: mockMiddleware }
        })));
    });
    it("can connect to web socket", async () => {
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        await new Promise<void>((resolve, reject) => {
            client.on('open', () => {
                client.close();
                resolve();
            });
            client.on('error', (err) => reject(err));
        });
    });

    it("rejects a message carrying an invalid token", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: false, reason: "invalid" });
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        const received = await new Promise<{ code: number, reason: string }>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth", token: "X" }));
            });
            client.on('close', (code, reason) => {
                resolve({ code, reason: reason.toString() });
            });
            client.on('message', () => reject(new Error("expected close, but received a message")));
            client.on('error', (err) => reject(err));
        });
        expect(received.code).toBe(4001);
        expect(received.reason).toBe("Invalid token.");
    });

    it("closes the connection with code and reason when message is not Json-typed", async () => {
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        const received = await new Promise<{ code: number, reason: string }>((resolve, reject) => {
            client.on('open', () => {
                client.send("not json-typed at all");
            });
            client.on('close', (code, reason) => {
                resolve({ code, reason: reason.toString() });
            });
            client.on('message', () => reject(new Error("expected close, but received a message")));
            client.on('error', (err) => reject(err));
        });
        expect(received.code).toBe(4001);
        expect(received.reason).toBe("Invalid token.");
    });
    it("rejects a message without a token", async () => {
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        const received = await new Promise<{ code: number, reason: string }>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth" }));
            });
            client.on('close', (code, reason) => {
                resolve({ code, reason: reason.toString() });
            });
            client.on('message', () => reject(new Error("expected close, but received a message")));
            client.on('error', (err) => reject(err));
        });
        expect(received.code).toBe(4001);
        expect(received.reason).toBe("Invalid token.");
    });
    it("rejects a message without a type", async () => {
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        const received = await new Promise<{ code: number, reason: string }>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ token: "X" }));
            });
            client.on('close', (code, reason) => {
                resolve({ code, reason: reason.toString() });
            });
            client.on('message', () => reject(new Error("expected close, but received a message")));
            client.on('error', (err) => reject(err));
        });
        expect(received.code).toBe(4001);
        expect(received.reason).toBe("Invalid token.");
    });
    it("closes the connection after the authentication timeout", async () => {
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        const received = await new Promise<{ code: number, reason: string }>((resolve, reject) => {
            client.on('open', () => {
                capturedCallback();
            });
            client.on('close', (code, reason) => {
                resolve({ code, reason: reason.toString() });
            });
            client.on('message', () => reject(new Error("expected close, but received a message")));
            client.on('error', (err) => reject(err));
        });
        expect(received.code).toBe(4003);
        expect(received.reason).toBe("Authentication timeout.");
    });
    it("keeps the connection open after an authentication message", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockReturnValue("sub-01");
        mockParticipantResolver.resolve = vi.fn().mockResolvedValue({ username: "quiz_buzzer_01" });
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        await new Promise<void>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth", token: "X" }));
            });
            client.on('message', () => {
                capturedCallback();
                setTimeout(() => resolve(), 100);   // fenêtre : si un 4003 devait tomber, il tombe avant
            });
            client.on('close', (code) => {
                if (code === 4003) reject(new Error("authentication timeout fired after a message"));
            });
            client.on('error', (err) => reject(err));
        });
        client.close();
    });
    it("closes the connection when the token has expired", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: false, reason: "expired" })
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        const received = await new Promise<{ code: number, reason: string }>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth", token: "X" }));
            });
            client.on('close', (code, reason) => {
                resolve({ code, reason: reason.toString() });
            });
            client.on('message', () => reject(new Error("expected close, but received a message")));
            client.on('error', (err) => reject(err));
        });
        expect(received.code).toBe(4002);
        expect(received.reason).toBe("Token expired.");
        expect(mockWsEventReporter.tokenExpired).toHaveBeenCalledWith("127.0.0.1");
    });
    it("closes the connection when the subject resolves to no participant", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockReturnValue("sub-01");
        mockParticipantResolver.resolve = vi.fn().mockResolvedValue(null);
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        const received = await new Promise<{ code: number, reason: string }>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth", token: "X" }));
            });
            client.on('close', (code, reason) => {
                resolve({ code, reason: reason.toString() });
            });
            client.on('message', () => reject(new Error("expected close, but received a message")));
            client.on('error', (err) => reject(err));
        });
        expect(received.code).toBe(4001);
        expect(received.reason).toBe("Invalid token.");
    });
    it("replies with auth_success carrying the username", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockReturnValue("resolved-sub");
        mockParticipantResolver.resolve = vi.fn()
            .mockImplementation((sub) => sub === "resolved-sub" ? { username: "quiz_buzzer_01" } : { username: "wrong" });
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        const received = await new Promise<{ username: string }>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth", token: "X" }));
            });
            client.on('error', (err) => reject(err));
            client.on('message', (data) => {
                resolve(parseJson(rawDataToString(data)));
            });
        });
        expect(received.username).toBe("quiz_buzzer_01");
        client.close();
    });
    it.each([
        [UserRole.PLAYER, "buzzer"],
        [UserRole.ADMIN, "admin"],
    ])("replies with auth_success carrying the role for %s", async (role, expectedLabel) => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockReturnValue("resolved-sub");
        mockParticipantResolver.resolve = vi.fn().mockResolvedValue({ id: "any-id", username: "any-user-name", role });
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        const received = await new Promise<{ role: string }>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth", token: "X" }));
            });
            client.on('error', (err) => reject(err));
            client.on('message', (data) => {
                resolve(parseJson(rawDataToString(data)));
            });
        });
        expect(received.role).toBe(expectedLabel);
        client.close();
    });
    it("replies with auth_success carrying the remaining time for token", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockReturnValue("resolved-sub");
        mockParticipantResolver.resolve = vi.fn().mockResolvedValue({ id: "any-id", username: "any-user-name", role: UserRole.PLAYER });
        const frozenNowInSeconds = new Date('2026-04-02T14:32:07').getTime() / 1000;
        mockExpirationExtractor.extract = vi.fn().mockReturnValue(frozenNowInSeconds + 3600);
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        const received = await new Promise<{ expires_in: number }>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth", token: "X" }));
            });
            client.on('error', (err) => reject(err));
            client.on('message', (data) => {
                resolve(parseJson(rawDataToString(data)));
            });
        });
        expect(received.expires_in).toBe(3600);
        client.close();
    });
    it("reports the connection with IP address even when authentication fails", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: false, reason: "invalid" });
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        await new Promise<void>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth", token: "X" }));
            });
            client.on('close', () => resolve());
            client.on('message', () => reject(new Error("expected close, but received a message")));
            client.on('error', (err) => reject(err));
        });
        expect(mockWsEventReporter.connected).toHaveBeenCalledWith("127.0.0.1");
    });
    it("rejects a first message that is the JSON null with 4001 and reports the invalid token", async () => {
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        client.on('open', () => client.send("null"));
        const received = await new Promise<{ code: number, reason: string }>((resolve) => {
            client.on('close', (code, reason) => resolve({ code, reason: reason.toString() }));
        });
        expect(received).toEqual({ code: 4001, reason: "Invalid token." });
        expect(mockWsEventReporter.invalidToken).toHaveBeenCalledWith("127.0.0.1");
    });
    it("rejects an auth message whose token is not a string with 4001, without asking the token validator", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockReturnValue("resolved-sub");
        mockParticipantResolver.resolve = vi.fn().mockResolvedValue({ id: "any-id", username: "any-user-name", role: UserRole.PLAYER });
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        client.on('open', () => client.send(JSON.stringify({ type: "auth", token: 42 })));
        const outcome = await new Promise<{ code: number, reason: string } | { message: string }>((resolve) => {
            client.on('message', (data) => resolve({ message: rawDataToString(data) }));
            client.on('close', (code, reason) => resolve({ code, reason: reason.toString() }));
        });
        client.close();
        expect(outcome).toEqual({ code: 4001, reason: "Invalid token." });
        expect(mockWsEventReporter.invalidToken).toHaveBeenCalledWith("127.0.0.1");
        expect(mockTokenValidator.inspectToken).not.toHaveBeenCalled();
    });
    it("reports an authentication failure on an invalid token", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: false, reason: "invalid" });
        const client = new WebSocket(`wss://localhost:${port}/ws`);

        await new Promise<void>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth", token: "X" }));
            });
            client.on('close', () => {
                resolve();
            });
            client.on('message', () => reject(new Error("expected close, but received a message")));
            client.on('error', (err) => reject(err));
        });

        expect(mockWsEventReporter.invalidToken).toHaveBeenCalledWith("127.0.0.1");
    });
    it("reports an authentication failure when message is not Json-typed", async () => {
        const client = new WebSocket(`wss://localhost:${port}/ws`);

        await new Promise<void>((resolve, reject) => {
            client.on('open', () => {
                client.send("not json-typed at all");
            });
            client.on('close', () => {
                resolve();
            });
            client.on('message', () => reject(new Error("expected close, but received a message")));
            client.on('error', (err) => reject(err));
        });

        expect(mockWsEventReporter.invalidToken).toHaveBeenCalledWith("127.0.0.1");
    });
    it("reports an authentication failure when message has no type", async () => {
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        await new Promise<void>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ token: "X" }));
            });
            client.on('close', () => {
                resolve();
            });
            client.on('message', () => reject(new Error("expected close, but received a message")));
            client.on('error', (err) => reject(err));
        });

        expect(mockWsEventReporter.invalidToken).toHaveBeenCalledWith("127.0.0.1");
    });
    it("reports an authentication failure when message has no token", async () => {
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        await new Promise<void>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth" }));
            });
            client.on('close', () => {
                resolve();
            });
            client.on('message', () => reject(new Error("expected close, but received a message")));
            client.on('error', (err) => reject(err));
        });
        expect(mockWsEventReporter.invalidToken).toHaveBeenCalledWith("127.0.0.1");
    });
    it("reports an authentication failure when the subject resolves to no participant", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockReturnValue("sub-01");
        mockParticipantResolver.resolve = vi.fn().mockResolvedValue(null);
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        await new Promise<void>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth", token: "X" }));
            });
            client.on('close', () => {
                resolve();
            });
            client.on('message', () => reject(new Error("expected close, but received a message")));
            client.on('error', (err) => reject(err));
        });
        expect(mockWsEventReporter.invalidToken).toHaveBeenCalledWith("127.0.0.1");
    });

    it("reports an authentication failure after the authentication timeout", async () => {
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        await new Promise<void>((resolve, reject) => {
            client.on('open', () => {
                capturedCallback();
            });
            client.on('close', () => {
                resolve();
            });
            client.on('message', () => reject(new Error("expected close, but received a message")));
            client.on('error', (err) => reject(err));
        });
        expect(mockWsEventReporter.authenticationTimeout).toHaveBeenCalledWith("127.0.0.1");
    });
    it("keeps the connection open when an authenticated client sends another message", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockReturnValue("sub-01");
        mockParticipantResolver.resolve = vi.fn().mockResolvedValue({ username: "quiz_buzzer_01" });
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        let authenticated = false
        const received = await new Promise<{ code: number }>((resolve, reject) => {
            client.on('open', () => client.send(JSON.stringify({ type: "auth", token: "X" })))
            client.on('message', () => {
                if (!authenticated) {
                    authenticated = true
                    client.send("bonjour", () => client.close());
                } else {
                    reject(new Error("expected basic message, but received an authentication message"));
                }
            })
            client.on('close', (code) => resolve({ code }))
            client.on('error', (err) => reject(err))
        })
        expect(received.code).not.toBe(4001)
    });
    it("closes the first connection when a second connection is created for the same player", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockReturnValue("sub-01");
        mockParticipantResolver.resolve = vi.fn().mockResolvedValue({ username: "quiz_buzzer_01" });
        const clientA = new WebSocket(`wss://localhost:${port}/ws`);
        let clientB: WebSocket;
        let authenticated = false;
        let closeCodeA: number;
        let closeReasonA: string;
        const received = await new Promise<{ code: number, reason: string }>((resolve, reject) => {
            clientA.on('open', () => clientA.send(JSON.stringify({ type: "auth", token: "X" })));
            clientA.on('message', () => {
                if (!authenticated) {
                    authenticated = true
                    clientB = new WebSocket(`wss://localhost:${port}/ws`);
                    clientB.on('open', () => clientB.send(JSON.stringify({ type: "auth", token: "X" })));
                    clientB.on('message', () => {
                        setTimeout(() => resolve({ code: closeCodeA, reason: closeReasonA }), 100);
                    });
                    clientB.on('error', (err) => reject(err));
                }
            });
            clientA.on('close', (code, reason) => {
                closeCodeA = code;
                closeReasonA = reason.toString();
            });
            clientA.on('error', (err) => reject(err));
        });
        expect(received.code).toBe(4004);
        expect(received.reason).toBe("Session replaced.");
    });
    it("keeps the new session of a buzzer when its replaced connection closes", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockReturnValue("sub-01");
        mockParticipantResolver.resolve = vi.fn().mockResolvedValue({ username: "quiz_buzzer_01", role: UserRole.PLAYER });
        const clientA = new WebSocket(`wss://localhost:${port}/ws`);
        let clientB: WebSocket;
        let authenticated = false;
        const syncMessage = await new Promise<{ type: string, connected_buzzers: string[] }>((resolve, reject) => {
            clientA.on('open', () => clientA.send(JSON.stringify({ type: "auth", token: "X" })));
            clientA.on('message', () => {
                if (!authenticated) {
                    authenticated = true;
                    clientB = new WebSocket(`wss://localhost:${port}/ws`);
                    clientB.on('open', () => clientB.send(JSON.stringify({ type: "auth", token: "X" })));
                    clientB.on('message', (data) => {
                        const message = JSON.parse(rawDataToString(data)) as { type: string, connected_buzzers: string[] };
                        if (message.type === "auth_success") {
                            setTimeout(() => clientB.send(JSON.stringify({ type: "request_game_state" })), 100);
                        } else if (message.type === "game_state_sync") {
                            resolve(message);
                        }
                    });
                    clientB.on('error', (err) => reject(err));
                }
            });
            clientA.on('error', (err) => reject(err));
        });
        expect(syncMessage.connected_buzzers).toEqual(["quiz_buzzer_01"]);
        clientB!.close();
    });
    it("rejects a new connection when server is full", async () => {
        mockWsRouteConfiguration.maxConnections = 1;
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockImplementation(token => token === "token-A" ? "sub-A" : "sub-B");
        mockParticipantResolver.resolve = vi.fn().mockResolvedValue({ username: "quiz_buzzer_01", role: UserRole.PLAYER });
        const clientA = new WebSocket(`wss://localhost:${port}/ws`);
        let clientB: WebSocket;
        let authenticated = false;
        const received = await new Promise<{ code: number, reason: string }>((resolve, reject) => {
            clientA.on('open', () => clientA.send(JSON.stringify({ type: "auth", token: "token-A" })));
            clientA.on('message', () => {
                if (!authenticated) {
                    authenticated = true;
                    clientB = new WebSocket(`wss://localhost:${port}/ws`);
                    clientB.on('open', () => clientB.send(JSON.stringify({ type: "auth", token: "token-B" })));
                    clientB.on('message', () => reject(new Error("expected close, but received a message")));
                    clientB.on('close', (code, reason) => resolve({ code, reason: reason.toString() }));
                    clientB.on('error', (err) => reject(err));
                }
            });
            clientA.on('error', (err) => reject(err));
        });
        expect(received.code).toBe(4005);
        expect(received.reason).toBe("Server is full.");
    });
    it("reports that the server is full on new connection", async () => {
        mockWsRouteConfiguration.maxConnections = 1;
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockImplementation(token => token === "token-A" ? "sub-A" : "sub-B");
        mockParticipantResolver.resolve = vi.fn().mockResolvedValue({ username: "quiz_buzzer_01", role: UserRole.PLAYER });
        const clientA = new WebSocket(`wss://localhost:${port}/ws`);
        let clientB: WebSocket;
        let authenticated = false;
        await new Promise<{ code: number, reason: string }>((resolve, reject) => {
            clientA.on('open', () => clientA.send(JSON.stringify({ type: "auth", token: "token-A" })));
            clientA.on('message', () => {
                if (!authenticated) {
                    authenticated = true;
                    clientB = new WebSocket(`wss://localhost:${port}/ws`);
                    clientB.on('open', () => clientB.send(JSON.stringify({ type: "auth", token: "token-B" })));
                    clientB.on('message', () => reject(new Error("expected close, but received a message")));
                    clientB.on('close', (code, reason) => resolve({ code, reason: reason.toString() }));
                    clientB.on('error', (err) => reject(err));
                }
            });
            clientA.on('error', (err) => reject(err));
        });
        expect(mockWsEventReporter.serverFull).toHaveBeenCalledWith("127.0.0.1");
    });
    it("closes the first connection when a second connection is created for an admin", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockImplementation(token => token === "token-A" ? "sub-A" : "sub-B");
        mockParticipantResolver.resolve = vi.fn().mockResolvedValue({ username: "quiz_buzzer_01", role: UserRole.ADMIN });
        const clientA = new WebSocket(`wss://localhost:${port}/ws`);
        let clientB: WebSocket;
        let authenticated = false;
        let closeCodeA: number;
        let closeReasonA: string;
        const received = await new Promise<{ code: number, reason: string }>((resolve, reject) => {
            clientA.on('open', () => clientA.send(JSON.stringify({ type: "auth", token: "token-A" })));
            clientA.on('message', () => {
                if (!authenticated) {
                    authenticated = true
                    clientB = new WebSocket(`wss://localhost:${port}/ws`);
                    clientB.on('open', () => clientB.send(JSON.stringify({ type: "auth", token: "token-B" })));
                    clientB.on('message', () => {
                        setTimeout(() => resolve({ code: closeCodeA, reason: closeReasonA }), 100);
                    });
                    clientB.on('error', (err) => reject(err));
                }
            });
            clientA.on('close', (code, reason) => {
                closeCodeA = code;
                closeReasonA = reason.toString();
            });
            clientA.on('error', (err) => reject(err));
        });
        expect(received.code).toBe(4004);
        expect(received.reason).toBe("Session replaced.");
    });
    it("keeps a connected buzzer open when an admin connects", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockImplementation(token => token === "token-A" ? "sub-A" : "sub-B");
        mockParticipantResolver.resolve = vi.fn().mockImplementation(sub => sub === "sub-A" ? { username: "quiz_buzzer_01", role: UserRole.PLAYER } : { username: "admin", role: UserRole.ADMIN });
        const clientA = new WebSocket(`wss://localhost:${port}/ws`);
        let clientB: WebSocket;
        let authenticated = false;
        await new Promise<void>((resolve, reject) => {
            clientA.on('open', () => clientA.send(JSON.stringify({ type: "auth", token: "token-A" })));
            clientA.on('message', () => {
                if (!authenticated) {
                    authenticated = true;
                    clientB = new WebSocket(`wss://localhost:${port}/ws`);
                    clientB.on('open', () => clientB.send(JSON.stringify({ type: "auth", token: "token-B" })));
                    clientB.on('message', () => {
                        setTimeout(() => resolve(), 100);
                    });
                    clientB.on('error', (err) => reject(err));
                }
            });
            clientA.on('close', (code) => {
                if (code === 4004) {
                    reject(new Error("Buzzer was evicted by admin connection"));
                }
            });
            clientA.on('error', (err) => reject(err));
        });
        expect(clientA.readyState).toBe(WebSocket.OPEN);
        clientA.close();
        clientB!.close();
    });
    it("reports authentication success", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockReturnValue("resolved-sub");
        mockParticipantResolver.resolve = vi.fn().mockReturnValue({ username: "quiz_buzzer_01" });
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        await new Promise<void>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth", token: "X" }));
            });
            client.on('error', (err) => reject(err));
            client.on('message', (data) => {
                resolve(parseJson(rawDataToString(data)));
            });
        });
        expect(mockWsEventReporter.authenticated).toHaveBeenCalled();
        client.close();
    });
    it("reports authentication success with buzzers connected", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockImplementation(token => {
            if (token === "token-A") {
                return "sub-A";
            } else if (token === "token-B") {
                return "sub-B";
            } else {
                return "sub-C";
            }
        });
        mockParticipantResolver.resolve = vi.fn().mockImplementation(sub => {
            if (sub === "sub-A") {
                return { username: "quiz_buzzer_01", role: UserRole.PLAYER };
            } else if (sub === "sub-B") {
                return { username: "quiz_buzzer_02", role: UserRole.PLAYER };
            } else {
                return { username: "admin", role: UserRole.ADMIN };
            }
        });
        const clientA = new WebSocket(`wss://localhost:${port}/ws`);
        let clientB: WebSocket;
        let clientC: WebSocket;
        let clientAAuthenticated = false;
        let clientBAuthenticated = false;
        await new Promise<void>((resolve, reject) => {
            clientA.on('open', () => clientA.send(JSON.stringify({ type: "auth", token: "token-A" })));
            clientA.on('message', () => {
                if (!clientAAuthenticated) {
                    clientAAuthenticated = true;
                    clientB = new WebSocket(`wss://localhost:${port}/ws`);
                    clientB.on('open', () => clientB.send(JSON.stringify({ type: "auth", token: "token-B" })));
                    clientB.on('message', () => {
                        if (!clientBAuthenticated) {
                            clientBAuthenticated = true;
                            clientC = new WebSocket(`wss://localhost:${port}/ws`);
                            clientC.on('open', () => clientC.send(JSON.stringify({ type: "auth", token: "token-C" })));
                            clientC.on('message', () => resolve());
                            clientC.on('error', (err) => reject(err));
                        }
                    });
                    clientB.on('error', (err) => reject(err));
                }
            });
            clientA.on('error', (err) => reject(err));
        });
        clientA.close();
        clientB!.close();
        clientC!.close();
        expect(mockWsEventReporter.authenticated).toHaveBeenLastCalledWith(expect.objectContaining({ username: expect.any(String) as unknown, role: expect.any(String) as unknown, ip: expect.any(String) as unknown, buzzersConnected: 2, adminConnected: true, buzzersMax: 5 }));
    });
    it("reports authentication success without an admin connected", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockReturnValue("resolved-sub");
        mockParticipantResolver.resolve = vi.fn().mockReturnValue({ username: "quiz_buzzer_01", role: UserRole.PLAYER });
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        await new Promise<void>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth", token: "X" }));
            });
            client.on('error', (err) => reject(err));
            client.on('message', (data) => {
                resolve(parseJson(rawDataToString(data)));
            });
        });
        expect(mockWsEventReporter.authenticated).toHaveBeenCalledWith(expect.objectContaining({ username: expect.any(String) as unknown, role: expect.any(String) as unknown, ip: expect.any(String) as unknown, buzzersConnected: 1, adminConnected: false, buzzersMax: 5 }));
        client.close();
    });
    it("reports disconnection", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockReturnValue("resolved-sub");
        mockParticipantResolver.resolve = vi.fn().mockReturnValue({ username: "quiz_buzzer_01", role: UserRole.PLAYER });
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        await new Promise<void>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth", token: "X" }));
            });
            client.on('error', (err) => reject(err));
            client.on('message', () => {
                client.close();
                setTimeout(resolve, 100);
            });
        });
        expect(mockWsEventReporter.disconnected).toHaveBeenCalled();
    });
    it("does not report a disconnection when the client was never authenticated", async () => {
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        await new Promise<void>((resolve, reject) => {
            client.on('open', () => {
                client.close();
                setTimeout(resolve, 100);
            });
            client.on('error', (err) => reject(err));
        });
        expect(mockWsEventReporter.disconnected).not.toHaveBeenCalled();
    });
    it("reports the remaining clients when one disconnects", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockImplementation(token => token === "token-A" ? "sub-A" : "sub-B");
        mockParticipantResolver.resolve = vi.fn().mockResolvedValue({ username: "quiz_buzzer_01", role: UserRole.PLAYER });
        const clientA = new WebSocket(`wss://localhost:${port}/ws`);
        let clientB: WebSocket;
        let authenticated = false;
        await new Promise<void>((resolve, reject) => {
            clientA.on('open', () => clientA.send(JSON.stringify({ type: "auth", token: "token-A" })));
            clientA.on('message', () => {
                if (!authenticated) {
                    authenticated = true
                    clientB = new WebSocket(`wss://localhost:${port}/ws`);
                    clientB.on('open', () => clientB.send(JSON.stringify({ type: "auth", token: "token-B" })));
                    clientB.on('message', () => {
                        clientA.close();
                        setTimeout(resolve, 100);
                    });
                    clientB.on('error', (err) => reject(err));
                }
            });
            clientA.on('error', (err) => reject(err));
        });
        expect(mockWsEventReporter.disconnected).toHaveBeenCalledWith(expect.objectContaining({ username: expect.any(String) as unknown, role: expect.any(String) as unknown, ip: expect.any(String) as unknown, closeCode: expect.any(Number) as unknown, buzzersConnected: 1, adminConnected: false, buzzersMax: 5 }));
    });
    it("reports a player connection to the admin", async () => {
        let receivedType: string | undefined;
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockImplementation(token => token === "token-A" ? "sub-A" : "sub-B");
        mockParticipantResolver.resolve = vi.fn().mockImplementation(
            sub => {
                if (sub === "sub-A") {
                    return { username: "admin", role: UserRole.ADMIN };
                } else {
                    return { username: "quiz_buzzer_01", role: UserRole.PLAYER };
                }
            });
        const clientA = new WebSocket(`wss://localhost:${port}/ws`);
        let clientB: WebSocket;
        let authenticated = false;
        await new Promise<void>((resolve, reject) => {
            clientA.on('open', () => clientA.send(JSON.stringify({ type: "auth", token: "token-A" })));
            clientA.on('message', (data) => {
                if (!authenticated) {
                    authenticated = true
                    clientB = new WebSocket(`wss://localhost:${port}/ws`);
                    clientB.on('open', () => clientB.send(JSON.stringify({ type: "auth", token: "token-B" })));
                    clientB.on('error', (err) => reject(err));
                } else {
                    receivedType = parseJson<{ type: string }>(rawDataToString(data)).type;
                    resolve();
                }
            });
            clientA.on('error', (err) => reject(err));
        });
        expect(receivedType).toBe("buzzer_connected");
    });
    it("does not report a player connection when no admin connected", async () => {
        let receivedType: string | undefined;
        let authenticated = false;
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockReturnValue("resolved-sub");
        mockParticipantResolver.resolve = vi.fn().mockReturnValue({ username: "quiz_buzzer_01", role: UserRole.PLAYER });
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        await new Promise<void>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth", token: "X" }));
            });
            client.on('error', (err) => reject(err));
            client.on('message', (data) => {
                if (!authenticated) {
                    authenticated = true;
                    setTimeout(resolve, 100);
                } else {
                    receivedType = parseJson<{ type: string }>(rawDataToString(data)).type;
                }
            });
        });
        expect(receivedType).toBeUndefined()
        client.close();
    });
    it("reports a player disconnection to the admin", async () => {
        let receivedType: string | undefined;
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockImplementation(token => token === "token-A" ? "sub-A" : "sub-B");
        mockParticipantResolver.resolve = vi.fn().mockImplementation(
            sub => {
                if (sub === "sub-A") {
                    return { username: "admin", role: UserRole.ADMIN };
                } else {
                    return { username: "quiz_buzzer_01", role: UserRole.PLAYER };
                }
            });
        const clientA = new WebSocket(`wss://localhost:${port}/ws`);
        let clientB: WebSocket;
        let authenticated = false;
        await new Promise<void>((resolve, reject) => {
            clientA.on('open', () => clientA.send(JSON.stringify({ type: "auth", token: "token-A" })));
            clientA.on('message', (data) => {
                if (!authenticated) {
                    authenticated = true
                    clientB = new WebSocket(`wss://localhost:${port}/ws`);
                    clientB.on('open', () => clientB.send(JSON.stringify({ type: "auth", token: "token-B" })));
                    clientB.on('message', () => clientB.close());
                    clientB.on('error', (err) => reject(err));
                } else {
                    const type = parseJson<{ type: string }>(rawDataToString(data)).type;
                    if (type === "buzzer_connected") return;
                    receivedType = type;
                    resolve();
                }
            });
            clientA.on('error', (err) => reject(err));
        });
        expect(receivedType).toBe("buzzer_disconnected");
    });
    it("does not report a player disconnection when no admin connected", async () => {
        let authenticated = false;
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockReturnValue("resolved-sub");
        mockParticipantResolver.resolve = vi.fn().mockReturnValue({ username: "quiz_buzzer_01", role: UserRole.PLAYER });
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        await new Promise<void>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth", token: "X" }));
            });
            client.on('error', (err) => reject(err));
            client.on('message', () => {
                if (!authenticated) {
                    authenticated = true;
                    client.close();
                    setTimeout(resolve, 100);
                }
            });
        });
        expect(mockWsEventReporter.disconnected).toHaveBeenCalled();
    });
    it("answers to the admin synchronisation request", async () => {
        let authenticated = false;
        let receivedType: string | undefined;
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockReturnValue("resolved-sub");
        mockParticipantResolver.resolve = vi.fn().mockReturnValue({ username: "admin", role: UserRole.ADMIN });
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        await new Promise<void>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth", token: "X" }));
            });
            client.on('error', (err) => reject(err));
            client.on('message', (data) => {
                if (!authenticated) {
                    authenticated = true;
                    client.send(JSON.stringify({ "type": "request_game_state" }));
                } else {
                    const type = parseJson<{ type: string }>(rawDataToString(data)).type;
                    if (type === "buzzer_connected") return;
                    receivedType = type;
                    resolve();
                }
            });
        });
        expect(receivedType).toBe("game_state_sync");
        client.close();
    });
    it("includes the connected buzzers in the game state sync", async () => {
        let connectedBuzzers: string[] = [];
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockImplementation(token => token === "token-A" ? "sub-A" : "sub-B");
        mockParticipantResolver.resolve = vi.fn().mockImplementation(
            sub => {
                if (sub === "sub-A") {
                    return { username: "admin", role: UserRole.ADMIN };
                } else {
                    return { username: "quiz_buzzer_01", role: UserRole.PLAYER };
                }
            });
        const playerSocket = new WebSocket(`wss://localhost:${port}/ws`);
        let adminSocket: WebSocket;
        let authenticated = false;
        await new Promise<void>((resolve, reject) => {
            playerSocket.on('open', () => playerSocket.send(JSON.stringify({ type: "auth", token: "token-B" })));
            playerSocket.on('message', () => {
                if (!authenticated) {
                    authenticated = true
                    adminSocket = new WebSocket(`wss://localhost:${port}/ws`);
                    adminSocket.on('message', (raw) => {
                        const msg = parseJson<{ type: string; connected_buzzers: typeof connectedBuzzers }>(rawDataToString(raw));
                        if (msg.type === 'auth_success') {
                            adminSocket.send(JSON.stringify({ type: 'request_game_state' }));
                            return;
                        }
                        if (msg.type === 'game_state_sync') {
                            connectedBuzzers = msg.connected_buzzers;
                            adminSocket.close();
                            resolve();
                        }
                    });
                    adminSocket.on('open', () => adminSocket.send(JSON.stringify({ type: "auth", token: "token-A" })));
                    adminSocket.on('error', (err) => reject(err));
                }
            });
            playerSocket.on('error', (err) => reject(err));
        });
        expect(connectedBuzzers).toContainEqual("quiz_buzzer_01");
        playerSocket.close();
    });
    it("closes the connection when an error is thrown", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockImplementation(() => { throw new Error(); });
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        const received = await new Promise<{ code: number, reason: string }>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth", token: "X" }));
            });
            client.on('close', (code, reason) => {
                resolve({ code, reason: reason.toString() });
            });
            client.on('message', () => reject(new Error("expected close, but received a message")));
            client.on('error', (err) => reject(err));
        });
        expect(received.code).toBe(1011);
    });
    it("reports an internal error when the processing throws", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockImplementation(() => { throw new Error(); });
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        await new Promise<void>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth", token: "X" }));
            });
            client.on('close', () => resolve());
            client.on('message', () => reject(new Error("expected close, but received a message")));
            client.on('error', (err) => reject(err));
        });
        expect(mockWsEventReporter.internalError).toHaveBeenCalledWith("127.0.0.1");
    });
    it("reports an internal error when resolving the participant rejects", async () => {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockReturnValue("resolved-sub");
        mockParticipantResolver.resolve = vi.fn().mockRejectedValue(new Error());
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        const received = await new Promise<{ code: number, reason: string }>((resolve, reject) => {
            client.on('open', () => {
                client.send(JSON.stringify({ type: "auth", token: "X" }));
            });
            client.on('close', (code, reason) => {
                resolve({ code, reason: reason.toString() });
            });
            client.on('message', () => reject(new Error("expected close, but received a message")));
            client.on('error', (err) => reject(err));
        });
        expect(received.code).toBe(1011);
        expect(mockWsEventReporter.internalError).toHaveBeenCalledWith("127.0.0.1");
    });
    it("rejects the sixteenth connection from the same ip within a minute", async () => {
        const openClients = Array.from({ length: 15 }, () => new WebSocket(`wss://localhost:${port}/ws`));
        await Promise.all(openClients.map(client =>
            new Promise<void>((resolve, reject) => {
                client.on('open', () => resolve());
                client.on('error', (err) => reject(err));
            })
        ));

        const sixteenthClient = new WebSocket(`wss://localhost:${port}/ws`);
        const closeCode = await new Promise<number>((resolve, reject) => {
            sixteenthClient.on('close', (code) => resolve(code));
            sixteenthClient.on('error', (err) => reject(err));
        });

        expect(closeCode).toBe(4006);

        openClients.forEach(c => c.close());
        sixteenthClient.close();
    });
    it("reports a connection rate limited when the sixteenth connection from the same ip within a minute is tried", async () => {
        const openClients = Array.from({ length: 15 }, () => new WebSocket(`wss://localhost:${port}/ws`));
        await Promise.all(openClients.map(client =>
            new Promise<void>((resolve, reject) => {
                client.on('open', () => resolve());
                client.on('error', (err) => reject(err));
            })
        ));

        const sixteenthClient = new WebSocket(`wss://localhost:${port}/ws`);
        await new Promise<void>((resolve, reject) => {
            sixteenthClient.on('close', resolve);
            sixteenthClient.on('error', (err) => reject(err));
        });

        expect(mockWsEventReporter.rateLimited).toHaveBeenCalledWith("127.0.0.1");

        openClients.forEach(c => c.close());
        sixteenthClient.close();
    });
    it("rejects an upgrade request on a different path of ws", async () => {
        const client = new WebSocket(`wss://localhost:${port}/wrong-path-for-test`);
        const received = await new Promise<{ code: number }>((resolve, reject) => {
            client.on('open', () => reject(new Error("upgrade should have been refused")));
            client.on('unexpected-response', (req, res) => {
                resolve({ code: res.statusCode! });
            });
            client.on('error', (err) => reject(err));
        });
        expect(received.code).toBe(404);
    });
    it("ignores a non-json message from an authenticated client and still answers its next request", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const gameState = waitForMessage(admin, "game_state_sync");
        admin.send("bonjour");
        admin.send(JSON.stringify({ type: "request_game_state" }));
        await expect(gameState).resolves.toEqual({ type: "game_state_sync", connected_buzzers: [] });
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
        admin.close();
    });
    it("accepts the reconnection of a connected player when the server is full", async () => {
        mockWsRouteConfiguration.maxConnections = 1;
        acceptAnyToken({ "token-A": UserRole.PLAYER });
        const replaced = await connectAuthenticated(port, "token-A");
        const reconnected = await connectAuthenticated(port, "token-A");
        expect(reconnected.answer).toMatchObject({ type: "auth_success", username: "user of token-A" });
        expect(mockWsEventReporter.serverFull).not.toHaveBeenCalled();
        replaced.client.close();
        reconnected.client.close();
    });
    it("accepts a second admin in place of the first when the server is full", async () => {
        mockWsRouteConfiguration.maxConnections = 1;
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.ADMIN });
        const replaced = await connectAuthenticated(port, "token-A");
        const replacing = await connectAuthenticated(port, "token-B");
        expect(replacing.answer).toMatchObject({ type: "auth_success", username: "user of token-B" });
        expect(mockWsEventReporter.serverFull).not.toHaveBeenCalled();
        replaced.client.close();
        replacing.client.close();
    });
    it("accepts the admin when the buzzers have reached the cap", async () => {
        mockWsRouteConfiguration.maxConnections = 2;
        acceptAnyToken({ "token-A": UserRole.PLAYER, "token-B": UserRole.PLAYER, "token-C": UserRole.ADMIN });
        const first = await connectAuthenticated(port, "token-A");
        const second = await connectAuthenticated(port, "token-B");
        const admin = await connectAuthenticated(port, "token-C");
        expect(admin.answer).toMatchObject({ type: "auth_success", username: "user of token-C", role: "admin" });
        expect(mockWsEventReporter.serverFull).not.toHaveBeenCalled();
        closeAll(first.client, second.client, admin.client);
    });
    it("does not count a connected admin against the cap of the buzzers, and refuses the buzzer beyond it", async () => {
        mockWsRouteConfiguration.maxConnections = 2;
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER, "token-C": UserRole.PLAYER, "token-D": UserRole.PLAYER });
        const admin = await connectAuthenticated(port, "token-A");
        const first = await connectAuthenticated(port, "token-B");
        const second = await connectAuthenticated(port, "token-C");
        const refused = await connectRefused(port, "token-D");
        expect(refused).toEqual({ code: 4005, reason: "Server is full." });
        closeAll(admin.client, first.client, second.client);
    });
    it("reports the username of the disconnected player to the admin", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const disconnection = waitForMessage(admin, "buzzer_disconnected");
        const { client: player } = await connectAuthenticated(port, "token-B");
        player.close();
        await expect(disconnection).resolves.toEqual({ type: "buzzer_disconnected", username: "user of token-B" });
        admin.close();
    });
    it("answers only the request_game_state message of an authenticated client", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const received: string[] = [];
        admin.on('message', (data) => received.push(parseJson<{ type: string }>(rawDataToString(data)).type));
        admin.send(JSON.stringify({ type: "something_else" }));
        const gameState = waitForMessage(admin, "game_state_sync");
        admin.send(JSON.stringify({ type: "request_game_state" }));
        await gameState;
        expect(received).toEqual(["game_state_sync"]);
        admin.close();
    });
    it("reports that the admin is still connected when a player disconnects", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const { client: player } = await connectAuthenticated(port, "token-B");
        player.close();
        await vi.waitFor(() => expect(mockWsEventReporter.disconnected).toHaveBeenCalledWith(expect.objectContaining({ username: expect.any(String) as unknown, role: expect.any(String) as unknown, ip: expect.any(String) as unknown, closeCode: expect.any(Number) as unknown, buzzersConnected: 0, adminConnected: true, buzzersMax: 5 })));
        admin.close();
    });
    it("reports that no admin is connected when the admin disconnects", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const { client: player } = await connectAuthenticated(port, "token-B");
        admin.close();
        await vi.waitFor(() => expect(mockWsEventReporter.disconnected).toHaveBeenCalledWith(expect.objectContaining({ username: expect.any(String) as unknown, role: expect.any(String) as unknown, ip: expect.any(String) as unknown, closeCode: expect.any(Number) as unknown, buzzersConnected: 1, adminConnected: false, buzzersMax: 5 })));
        player.close();
    });
    it("does not tell a player that another player disconnected", async () => {
        acceptAnyToken({ "token-A": UserRole.PLAYER, "token-B": UserRole.PLAYER });
        const { client: staying } = await connectAuthenticated(port, "token-A");
        const received: string[] = [];
        staying.on('message', (data) => received.push(parseJson<{ type: string }>(rawDataToString(data)).type));
        const { client: leaving } = await connectAuthenticated(port, "token-B");
        leaving.close();
        await vi.waitFor(() => expect(mockWsEventReporter.disconnected).toHaveBeenCalled());
        const gameState = waitForMessage(staying, "game_state_sync");
        staying.send(JSON.stringify({ type: "request_game_state" }));
        await gameState;
        expect(received).toEqual(["game_state_sync"]);
        staying.close();
    });
    it("keeps the place of a buzzer in the connection order when it reconnects", async () => {
        acceptAnyToken({ "token-A": UserRole.PLAYER, "token-B": UserRole.PLAYER });
        const first = await connectAuthenticated(port, "token-A");
        const second = await connectAuthenticated(port, "token-B");
        const reconnected = await connectAuthenticated(port, "token-A");
        const gameState = waitForMessage(second.client, "game_state_sync");
        second.client.send(JSON.stringify({ type: "request_game_state" }));
        await expect(gameState).resolves.toEqual({
            type: "game_state_sync",
            connected_buzzers: ["user of token-A", "user of token-B"]
        });
        first.client.close();
        second.client.close();
        reconnected.client.close();
    });
    it("registers an authenticated buzzer in the registry of its configuration, so that the game can read the buzzers connected", async () => {
        acceptAnyToken({ "token-A": UserRole.PLAYER });

        const { client } = await connectAuthenticated(port, "token-A");

        expect(registry.players().map(player => player.username)).toEqual(["user of token-A"]);
        client.close();
    });
    it("keeps the first connection time of a buzzer when it reconnects", async () => {
        acceptAnyToken({ "token-A": UserRole.PLAYER, "token-B": UserRole.PLAYER });
        // The tokens are still valid when the clock is moved: a token expired at its authentication would close the connection (US-021 CA-5 to CA-7).
        mockExpirationExtractor.extract = vi.fn().mockReturnValue(Date.parse("2026-11-29T11:10:00Z") / 1000);
        mockClock.now = () => new Date("2026-11-29T10:00:00Z");
        const first = await connectAuthenticated(port, "token-A");
        mockClock.now = () => new Date("2026-11-29T10:05:00Z");
        const second = await connectAuthenticated(port, "token-B");
        mockClock.now = () => new Date("2026-11-29T10:10:00Z");
        const reconnected = await connectAuthenticated(port, "token-A");

        expect(registry.players()).toMatchObject([
            { username: "user of token-A", connectedAt: "2026-11-29T10:00:00.000Z" },
            { username: "user of token-B", connectedAt: "2026-11-29T10:05:00.000Z" }
        ]);
        first.client.close();
        second.client.close();
        reconnected.client.close();
    });
    it("reports an ignored message when an authenticated client sends invalid JSON", async () => {
        await expectIgnored(UserRole.ADMIN, "bonjour", "invalid_message");
    });
    it.each(["null", "42", '"x"', "[]", '[{"type":"request_game_state"}]'])("reports an ignored message when an authenticated client sends the valid JSON %s that is not an object", async (raw) => {
        await expectIgnored(UserRole.ADMIN, raw, "invalid_message");
    });
    it.each([
        '{"type":"something_else"}',
        '{"type":"REQUEST_GAME_STATE"}',
        '{"type":"auth","token":"token-A"}',
        '{}',
        '{"type":42}',
        '{"type":null}',
        '{"token":"token-A"}'
    ])("reports an ignored message with an unknown type when an authenticated client sends %s", async (raw) => {
        await expectIgnored(UserRole.ADMIN, raw, "unknown_type");
    });
    it.each([
        [UserRole.ADMIN, '{"type":"auth_refresh"}'],
        [UserRole.PLAYER, '{"type":"auth_refresh"}'],
        [UserRole.PLAYER, '{"type":"auth_refresh","token":42}'],
        [UserRole.ADMIN, '{"type":"auth_refresh","token":null}'],
        [UserRole.PLAYER, '{"type":"auth_refresh","token":["token-B"]}'],
        [UserRole.ADMIN, '{"type":"auth_refresh","value":"token-A"}']
    ])("US-021/CA-16 and CA-17 answers with an INVALID_MESSAGE error naming token, to the sender alone, and keeps the connection, an auth_refresh sent by the role %s as %s", async (role, raw) => {
        acceptAnyToken({ "token-X": role });
        const { client } = await connectAuthenticated(port, "token-X");
        const pending = receiveUntil(client, "game_state_sync");
        client.send(raw);
        client.send(JSON.stringify({ type: "request_game_state" }));
        const received = await pending;
        client.close();

        expect(received).toHaveLength(2);
        expect(received[0]).toEqual({ type: "error", code: "INVALID_MESSAGE", message: "Missing or invalid field: token." });
        expect(mockWsEventReporter.messageIgnored).toHaveBeenCalledExactlyOnceWith("127.0.0.1", "invalid_message");
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it.each([
        "trigger_title", "trigger_choices", "trigger_correction", "trigger_next_question", "validate_answer", "invalidate_answer", "trigger_intermediate_ranking", "trigger_media"
    ])("reports an ignored message when a buzzer sends the control message %s", async (type) => {
        await expectIgnored(UserRole.PLAYER, JSON.stringify({ type, media: "image" }), "not_permitted_for_role");
        expect(gamePilot.announceTitle).not.toHaveBeenCalled();
        expect(gamePilot.revealChoices).not.toHaveBeenCalled();
        expect(gamePilot.correctQuestion).not.toHaveBeenCalled();
        expect(gamePilot.moveToNextQuestion).not.toHaveBeenCalled();
        expect(gamePilot.intermediateRanking).not.toHaveBeenCalled();
        expect(gamePilot.announceMedia).not.toHaveBeenCalled();
    });
    it("US-018/CA-15 reports an ignored message, plays nothing and answers nothing when a buzzer sends trigger_system_sound", async () => {
        const { adminMessages, buzzerMessages } = await sendWithTwoBuzzers("buzzer", { type: "trigger_system_sound", sound_id: "WAITING" });

        expect(adminMessages).toEqual([GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[GAME_STATE_SYNC], [GAME_STATE_SYNC]]);
        expect(mockWsEventReporter.messageIgnored).toHaveBeenCalledExactlyOnceWith("127.0.0.1", "not_permitted_for_role");
        expect(mockWsEventReporter.systemSoundSent).not.toHaveBeenCalled();
        expect(mockWsEventReporter.systemSoundNoTargets).not.toHaveBeenCalled();
    });
    it("US-018/CA-16 and CA-19 (aligned on US-009/CA-10 and CA-11, #197) closes the connection with 4001, and plays nothing, when the first message of a client is a trigger_system_sound", async () => {
        await expectClosedBeforeAuthentication({ type: "trigger_system_sound", sound_id: "WAITING" });

        expect(mockWsEventReporter.systemSoundSent).not.toHaveBeenCalled();
    });
    it.each(["answer", "buzz"])("reports an ignored message when the admin sends the buzzer message %s", async (type) => {
        await expectIgnored(UserRole.ADMIN, JSON.stringify({ type, value: "A" }), "not_permitted_for_role");
        expect(gamePilot.recordAnswer).not.toHaveBeenCalled();
    });
    it.each(["WAITING", "SUSPENSE"])("US-018/CA-10 sends play_system_sound with %s to every buzzer, and nothing to the admin, when the admin triggers it without targets", async (soundId) => {
        const { adminMessages, buzzerMessages } = await sendWithTwoBuzzers("admin", { type: "trigger_system_sound", sound_id: soundId });

        expect(adminMessages).toEqual([GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[playSound(soundId), GAME_STATE_SYNC], [playSound(soundId), GAME_STATE_SYNC]]);
    });
    it("US-018/CA-11 sends play_system_sound only to the buzzers named in targets, and reports the usernames that are no buzzer connected, as warnings", async () => {
        const targets = ["user of token-C", "user of token-A", "unknown_buzzer"];
        const { adminMessages, buzzerMessages } = await sendWithTwoBuzzers("admin", { type: "trigger_system_sound", sound_id: "SUSPENSE", targets });

        expect(adminMessages).toEqual([GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[GAME_STATE_SYNC], [playSound("SUSPENSE"), GAME_STATE_SYNC]]);
        expect(mockWsEventReporter.systemSoundTargetNotConnected).toHaveBeenCalledTimes(2);
        expect(mockWsEventReporter.systemSoundTargetNotConnected).toHaveBeenCalledWith({ sound_id: "SUSPENSE", username: "user of token-A" });
        expect(mockWsEventReporter.systemSoundTargetNotConnected).toHaveBeenCalledWith({ sound_id: "SUSPENSE", username: "unknown_buzzer" });
        expect(mockWsEventReporter.systemSoundSent).toHaveBeenCalledExactlyOnceWith({ sound_id: "SUSPENSE", trigger: "manual", targets_reached: 1 });
    });
    it("US-018/CA-10 plays the sound on every buzzer, as without targets, when targets is an empty array", async () => {
        const { buzzerMessages } = await sendWithTwoBuzzers("admin", { type: "trigger_system_sound", sound_id: "WAITING", targets: [] });

        expect(buzzerMessages).toEqual([[playSound("WAITING"), GAME_STATE_SYNC], [playSound("WAITING"), GAME_STATE_SYNC]]);
    });
    it.each([
        ["is absent", {}],
        ["is empty", { sound_id: "" }],
        ["is null", { sound_id: null }],
        ["is a number", { sound_id: 42 }],
        ["is an array", { sound_id: ["WAITING"] }]
    ])("US-018/CA-12 sends an INVALID_MESSAGE error to the admin alone, and plays nothing, when sound_id %s", async (_case, fields) => {
        const outcome = await sendWithTwoBuzzers("admin", { type: "trigger_system_sound", ...fields });

        expectRefusedToTheAdminAlone(outcome, INVALID_SOUND_ID_MESSAGE);
        expect(mockWsEventReporter.systemSoundSent).not.toHaveBeenCalled();
        expect(mockWsEventReporter.systemSoundNoTargets).not.toHaveBeenCalled();
    });
    it.each(["waiting", "NOT_A_SOUND", " WAITING", "BUZZ_PRESSED ", "toString", "constructor"])("US-018/CA-13 sends an UNKNOWN_SYSTEM_SOUND error to the admin alone, and plays nothing, when sound_id is %j, which is not of the catalogue", async (soundId) => {
        const outcome = await sendWithTwoBuzzers("admin", { type: "trigger_system_sound", sound_id: soundId });

        expectRefusedToTheAdminAlone(outcome, { type: "error", code: "UNKNOWN_SYSTEM_SOUND", message: "Unknown system sound identifier." });
        expect(mockWsEventReporter.systemSoundSent).not.toHaveBeenCalled();
    });
    it.each(["BUZZ_PRESSED", "BUZZ_LOCKED", "BUZZ_INVALIDATED", "CORRECT_ANSWER", "WRONG_ANSWER", "TIMER_END", "GAME_START", "GAME_END", "WAITING", "SUSPENSE"])(
        "US-018/CA-10 accepts %s, an identifier of the catalogue of ten sounds", async (soundId) => {
        const { adminMessages } = await sendWithTwoBuzzers("admin", { type: "trigger_system_sound", sound_id: soundId });

        expect(adminMessages).toEqual([GAME_STATE_SYNC]);
        expect(mockWsEventReporter.systemSoundSent).toHaveBeenCalledExactlyOnceWith({ sound_id: soundId, trigger: "manual", targets_reached: 2 });
    });
    it.each([
        ["is a string", "user of token-B"],
        ["is null", null],
        ["is an object", { 0: "user of token-B" }],
        ["is a number", 42],
        ["holds a number", ["user of token-B", 42]],
        ["holds null", [null]],
        ["holds an array", [["user of token-B"]]]
    ])("US-018/CA-11 (#197) sends an INVALID_MESSAGE error naming targets to the admin alone, and plays nothing, when targets %s", async (_case, targets) => {
        const outcome = await sendWithTwoBuzzers("admin", { type: "trigger_system_sound", sound_id: "WAITING", targets });

        expectRefusedToTheAdminAlone(outcome, INVALID_TARGETS_MESSAGE);
        expect(mockWsEventReporter.systemSoundSent).not.toHaveBeenCalled();
        expect(mockWsEventReporter.systemSoundTargetNotConnected).not.toHaveBeenCalled();
    });
    it.each([
        ["an unknown sound_id", { sound_id: "NOT_A_SOUND", targets: 42 }],
        ["a missing sound_id", { targets: 42 }],
        ["an empty sound_id", { sound_id: "", targets: 42 }]
    ])("US-018 (#197) reports targets, which is mistyped, before %s (decision #10)", async (_case, fields) => {
        const outcome = await sendWithTwoBuzzers("admin", { type: "trigger_system_sound", ...fields });

        expectRefusedToTheAdminAlone(outcome, INVALID_TARGETS_MESSAGE);
    });
    it("US-018 (#197) reports sound_id, before targets, when both are mistyped", async () => {
        const outcome = await sendWithTwoBuzzers("admin", { type: "trigger_system_sound", sound_id: 42, targets: 42 });

        expectRefusedToTheAdminAlone(outcome, INVALID_SOUND_ID_MESSAGE);
    });
    it("US-017/CA-23 and CA-37 sends play_sound_url with the jingle and the absolute URL of its file to every buzzer, and nothing to the admin, when the admin plays a jingle of the database without targets", async () => {
        jinglePaths.pathOf.mockReturnValue(JINGLE_PATH);

        const { adminMessages, buzzerMessages } = await sendWithTwoBuzzers("admin", { type: "play_sound", sound_id: JINGLE_ID });

        const jingle = { type: "play_sound_url", sound_id: JINGLE_ID, url: MEDIA_BASE_URL + JINGLE_PATH };
        expect(adminMessages).toEqual([GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[jingle, GAME_STATE_SYNC], [jingle, GAME_STATE_SYNC]]);
        expect(jinglePaths.pathOf).toHaveBeenCalledExactlyOnceWith(JINGLE_ID);
    });
    it("US-017/CA-22 and CA-24 sends play_sound_url only to the buzzers named in targets, and reports the usernames that are no buzzer connected, as warnings", async () => {
        jinglePaths.pathOf.mockReturnValue(JINGLE_PATH);
        const targets = ["user of token-C", "user of token-A", "unknown_buzzer", "user of token-C"];

        const { adminMessages, buzzerMessages } = await sendWithTwoBuzzers("admin", { type: "play_sound", sound_id: JINGLE_ID, targets });

        const jingle = { type: "play_sound_url", sound_id: JINGLE_ID, url: MEDIA_BASE_URL + JINGLE_PATH };
        expect(adminMessages).toEqual([GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[GAME_STATE_SYNC], [jingle, GAME_STATE_SYNC]]);
        expect(mockWsEventReporter.soundTargetNotConnected).toHaveBeenCalledTimes(2);
        expect(mockWsEventReporter.soundTargetNotConnected).toHaveBeenCalledWith({ sound_id: JINGLE_ID, username: "user of token-A" });
        expect(mockWsEventReporter.soundTargetNotConnected).toHaveBeenCalledWith({ sound_id: JINGLE_ID, username: "unknown_buzzer" });
        expect(mockWsEventReporter.soundPlayed).toHaveBeenCalledExactlyOnceWith({ sound_id: JINGLE_ID, targets_requested: 3, targets_reached: 1 });
    });
    it("US-017/CA-25 sends a SOUND_NOT_FOUND error to the admin alone, and plays nothing, when no jingle of the database has the sound_id", async () => {
        jinglePaths.pathOf.mockReturnValue(undefined);

        const outcome = await sendWithTwoBuzzers("admin", { type: "play_sound", sound_id: JINGLE_ID });

        expectRefusedToTheAdminAlone(outcome, SOUND_NOT_FOUND_MESSAGE);
        expect(jinglePaths.pathOf).toHaveBeenCalledExactlyOnceWith(JINGLE_ID);
        expect(mockWsEventReporter.soundPlayed).not.toHaveBeenCalled();
        expect(mockWsEventReporter.soundNoTargets).not.toHaveBeenCalled();
    });
    it.each([
        ["missing", {}],
        ["an empty string", { sound_id: "" }],
        ["null", { sound_id: null }],
        ["a number", { sound_id: 42 }],
        ["an array of the id", { sound_id: [JINGLE_ID] }]
    ])("US-017/CA-28 sends an INVALID_MESSAGE error naming sound_id to the admin alone, and plays nothing, when sound_id is %s", async (_case, fields) => {
        jinglePaths.pathOf.mockReturnValue(JINGLE_PATH);

        const outcome = await sendWithTwoBuzzers("admin", { type: "play_sound", ...fields });

        expectRefusedToTheAdminAlone(outcome, INVALID_SOUND_ID_MESSAGE);
        expect(jinglePaths.pathOf).not.toHaveBeenCalled();
        expect(mockWsEventReporter.soundPlayed).not.toHaveBeenCalled();
    });
    it.each([
        ["is a string", "user of token-B"],
        ["is null", null],
        ["is an object", { 0: "user of token-B" }],
        ["holds a number", ["user of token-B", 42]],
        ["holds an array", [["user of token-B"]]]
    ])("US-017/CA-28 sends an INVALID_MESSAGE error naming targets to the admin alone, and plays nothing, when targets %s", async (_case, targets) => {
        jinglePaths.pathOf.mockReturnValue(JINGLE_PATH);

        const outcome = await sendWithTwoBuzzers("admin", { type: "play_sound", sound_id: JINGLE_ID, targets });

        expectRefusedToTheAdminAlone(outcome, INVALID_TARGETS_MESSAGE);
        expect(mockWsEventReporter.soundPlayed).not.toHaveBeenCalled();
        expect(mockWsEventReporter.soundTargetNotConnected).not.toHaveBeenCalled();
    });
    it.each([
        ["a missing sound_id", { targets: 42 }],
        ["an empty sound_id", { sound_id: "", targets: 42 }]
    ])("US-017/CA-28 reports targets, which is mistyped, before %s (decisions #10 and #197)", async (_case, fields) => {
        const outcome = await sendWithTwoBuzzers("admin", { type: "play_sound", ...fields });

        expectRefusedToTheAdminAlone(outcome, INVALID_TARGETS_MESSAGE);
    });
    it.each(["not-a-uuid", `${JINGLE_ID}0`, ` ${JINGLE_ID}`, "019d9a00000070008000000000000001", "WAITING"])("US-017/CA-28 sends an INVALID_MESSAGE error naming sound_id to the admin alone, and looks for no jingle, when sound_id is %j, which is not a UUID", async (soundId) => {
        jinglePaths.pathOf.mockReturnValue(JINGLE_PATH);

        const outcome = await sendWithTwoBuzzers("admin", { type: "play_sound", sound_id: soundId });

        expectRefusedToTheAdminAlone(outcome, INVALID_SOUND_ID_MESSAGE);
        expect(jinglePaths.pathOf).not.toHaveBeenCalled();
    });
    it("US-017/CA-28 reports sound_id, before targets, when both are mistyped", async () => {
        const outcome = await sendWithTwoBuzzers("admin", { type: "play_sound", sound_id: 42, targets: 42 });

        expectRefusedToTheAdminAlone(outcome, INVALID_SOUND_ID_MESSAGE);
    });
    it("US-017/CA-28 reports mistyped targets before a jingle that is not in the database, which is not looked for", async () => {
        jinglePaths.pathOf.mockReturnValue(undefined);

        const outcome = await sendWithTwoBuzzers("admin", { type: "play_sound", sound_id: JINGLE_ID, targets: 42 });

        expectRefusedToTheAdminAlone(outcome, INVALID_TARGETS_MESSAGE);
        expect(jinglePaths.pathOf).not.toHaveBeenCalled();
    });
    it("US-017/CA-26 reports an ignored message, plays nothing and answers nothing when a buzzer sends play_sound", async () => {
        jinglePaths.pathOf.mockReturnValue(JINGLE_PATH);

        const { adminMessages, buzzerMessages } = await sendWithTwoBuzzers("buzzer", { type: "play_sound", sound_id: JINGLE_ID });

        expect(adminMessages).toEqual([GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[GAME_STATE_SYNC], [GAME_STATE_SYNC]]);
        expect(mockWsEventReporter.messageIgnored).toHaveBeenCalledExactlyOnceWith("127.0.0.1", "not_permitted_for_role");
        expect(jinglePaths.pathOf).not.toHaveBeenCalled();
        expect(mockWsEventReporter.soundPlayed).not.toHaveBeenCalled();
    });
    it("US-017/CA-27 (aligned on US-009/CA-10 and CA-11, #201) closes the connection with 4001, and plays nothing, when the first message of a client is a play_sound", async () => {
        jinglePaths.pathOf.mockReturnValue(JINGLE_PATH);

        await expectClosedBeforeAuthentication({ type: "play_sound", sound_id: JINGLE_ID });

        expect(jinglePaths.pathOf).not.toHaveBeenCalled();
    });
    it("answers the request_game_state message of a buzzer as it does for the admin", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        const { client: buzzer } = await connectAuthenticated(port, "token-B");
        const gameState = waitForMessage(buzzer, "game_state_sync");
        buzzer.send(JSON.stringify({ type: "request_game_state" }));
        await expect(gameState).resolves.toEqual({ type: "game_state_sync", connected_buzzers: ["user of token-B"] });
        expect(mockWsEventReporter.messageIgnored).not.toHaveBeenCalled();
        buzzer.close();
    });
    it("US-011/CA-4 and CA-5 sends question_title to the admin and to every buzzer when the pilot announces the title of the question", async () => {
        const { adminMessages, buzzerMessages } = await triggerTitleWithTwoBuzzers({ kind: "announced", question: QUESTION_TITLE });

        expect(adminMessages).toEqual([QUESTION_TITLE_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[QUESTION_TITLE_MESSAGE, GAME_STATE_SYNC], [QUESTION_TITLE_MESSAGE, GAME_STATE_SYNC]]);
        expect(gamePilot.announceTitle).toHaveBeenCalledOnce();
    });
    it("US-012/CA-4 and CA-5 sends question_open to the admin and to every buzzer when the pilot opens a SPEED question, and no question_title", async () => {
        const { adminMessages, buzzerMessages } = await triggerTitleWithTwoBuzzers({ kind: "opened", question: QUESTION_OPEN, open: OPEN_QUESTION });

        expect(adminMessages).toEqual([QUESTION_OPEN_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[QUESTION_OPEN_MESSAGE, GAME_STATE_SYNC], [QUESTION_OPEN_MESSAGE, GAME_STATE_SYNC]]);
    });
    it("US-012/CA-10 starts a timer of the time limit of the question, in milliseconds, when the pilot opens a SPEED question", async () => {
        await triggerTitleWithTwoBuzzers({ kind: "opened", question: QUESTION_OPEN, open: OPEN_QUESTION });

        expect(delaysScheduled()).toEqual([AUTH_TIMEOUT_MS, AUTH_TIMEOUT_MS, AUTH_TIMEOUT_MS, TICK_INTERVAL_MS, 15_000]);
    });
    it("US-012/CA-9 sends timer_tick with the seconds left that the pilot gives, as they are, to the admin and to every buzzer, five seconds after a SPEED question opens", async () => {
        vi.mocked(gamePilot.secondsLeft).mockReturnValue(10);

        const { adminMessages, buzzerMessages } = await tickWithTwoBuzzers("trigger_title", { kind: "opened", question: QUESTION_OPEN, open: OPEN_QUESTION });

        expect(gamePilot.secondsLeft).toHaveBeenCalledExactlyOnceWith(OPEN_QUESTION);
        expect(adminMessages).toEqual([QUESTION_OPEN_MESSAGE, TIMER_TICK_10, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[QUESTION_OPEN_MESSAGE, TIMER_TICK_10, GAME_STATE_SYNC], [QUESTION_OPEN_MESSAGE, TIMER_TICK_10, GAME_STATE_SYNC]]);
    });
    it("US-011/CA-11 sends timer_tick the same way five seconds after the choices of an MCQ are revealed", async () => {
        vi.mocked(gamePilot.secondsLeft).mockReturnValue(10);

        const { adminMessages } = await tickWithTwoBuzzers("trigger_choices", undefined, { kind: "revealed", question: QUESTION_CHOICES, open: OPEN_QUESTION });

        expect(gamePilot.secondsLeft).toHaveBeenCalledExactlyOnceWith(OPEN_QUESTION);
        expect(adminMessages).toEqual([expect.objectContaining({ type: "question_choices" }), TIMER_TICK_10, GAME_STATE_SYNC]);
    });
    it("US-011/CA-11 and US-012/CA-9 schedules the next tick five seconds after each tick that was sent, and tells the seconds left at each", async () => {
        vi.mocked(gamePilot.secondsLeft).mockReturnValueOnce(10).mockReturnValueOnce(5);

        const { adminMessages } = await tickWithTwoBuzzers("trigger_title", { kind: "opened", question: QUESTION_OPEN, open: OPEN_QUESTION }, undefined, 2);

        expect(adminMessages).toEqual([QUESTION_OPEN_MESSAGE, TIMER_TICK_10, { type: "timer_tick", remaining_seconds: 5 }, GAME_STATE_SYNC]);
        expect(allDelaysScheduled().filter(delayMs => delayMs === TICK_INTERVAL_MS)).toHaveLength(3);
    });
    it("US-011/CA-11 and US-012/CA-9, CA-12 sends no tick, and schedules no other, when the pilot has no time to tell: the question is closed, buzzed on or over", async () => {
        vi.mocked(gamePilot.secondsLeft).mockReturnValue(undefined);

        const { adminMessages, buzzerMessages } = await tickWithTwoBuzzers("trigger_title", { kind: "opened", question: QUESTION_OPEN, open: OPEN_QUESTION });

        expect(adminMessages).toEqual([QUESTION_OPEN_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[QUESTION_OPEN_MESSAGE, GAME_STATE_SYNC], [QUESTION_OPEN_MESSAGE, GAME_STATE_SYNC]]);
        expect(allDelaysScheduled().filter(delayMs => delayMs === TICK_INTERVAL_MS)).toHaveLength(1);
    });
    it("US-012/CA-9 sends the tick to the buzzers alone when the admin has left", async () => {
        vi.mocked(gamePilot.secondsLeft).mockReturnValue(10);
        vi.mocked(gamePilot.announceTitle).mockReturnValue({ kind: "opened", question: QUESTION_OPEN, open: OPEN_QUESTION });
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        const { client: buzzer } = await connectAuthenticated(port, "token-B");
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const reception = receiveUntil(buzzer, "game_state_sync");
        admin.send(JSON.stringify({ type: "trigger_title" }));
        await vi.waitFor(() => expect(delaysScheduled()).toContain(15_000));
        admin.close();
        await vi.waitFor(() => expect(registry.admin()).toBeUndefined());
        tickCallbacks().at(0)?.();
        buzzer.send(JSON.stringify({ type: "request_game_state" }));

        expect(await reception).toEqual([QUESTION_OPEN_MESSAGE, TIMER_TICK_10, GAME_STATE_SYNC]);
        buzzer.close();
    });
    it("US-012/CA-9 reports an internal error, sends no tick and schedules no other when the pilot throws while giving the seconds left", async () => {
        vi.mocked(gamePilot.secondsLeft).mockImplementation(() => { throw new Error("no time"); });

        const { adminMessages } = await tickWithTwoBuzzers("trigger_title", { kind: "opened", question: QUESTION_OPEN, open: OPEN_QUESTION });

        expect(adminMessages).toEqual([QUESTION_OPEN_MESSAGE, GAME_STATE_SYNC]);
        expect(mockWsEventReporter.internalError).toHaveBeenCalledExactlyOnceWith("127.0.0.1");
        expect(allDelaysScheduled().filter(delayMs => delayMs === TICK_INTERVAL_MS)).toHaveLength(1);
    });
    it("US-012/CA-13 starts the ticks again with the timer when the pilot puts the question back in play", async () => {
        vi.mocked(gamePilot.secondsLeft).mockReturnValue(6);

        const { adminMessages } = await tickWithTwoBuzzers("invalidate_answer", undefined, undefined, 1, REOPENED_WITHOUT_CHARLIE);

        expect(adminMessages).toEqual([expect.objectContaining({ type: "buzz_unlocked" }), { type: "timer_tick", remaining_seconds: 6 }, GAME_STATE_SYNC]);
    });
    it("US-011/CA-11 cancels the ticks with the timer when the question is corrected", async () => {
        const tickCancel = vi.fn();
        const { admin } = await revealChoicesThenCorrect(() => QUESTION_CORRECTED, () => { }, tickCancel);

        expect(tickCancel).toHaveBeenCalledOnce();
        admin.close();
    });
    it("US-011/CA-36 cancels the ticks with the timer when the game is put in IN_ERROR", async () => {
        const tickCancel = vi.fn();
        const { admin } = await revealChoicesThenCorrect(() => { throw new GameInErrorError(GAME_ID, new Error("SQLITE_IOERR")); }, () => { }, tickCancel);

        expect(tickCancel).toHaveBeenCalledOnce();
        admin.close();
    });
    it("US-012/CA-12 cancels the ticks with the timer when the pilot locks the SPEED question on a buzz", async () => {
        const tickCancel = vi.fn();
        const { admin, buzzer } = await openSpeedQuestionThenBuzz(LOCKED_ON_CHARLIE, () => { }, tickCancel);

        await vi.waitFor(() => expect(tickCancel).toHaveBeenCalledOnce());
        [admin, buzzer].forEach(client => client.close());
    });
    it("US-012/CA-10, US-018/CA-4 to CA-6 asks the pilot to close the question, then sends timer_end then TIMER_END to the buzzers, then the results each followed by CORRECT_ANSWER or WRONG_ANSWER, to the admin and to every buzzer, when the timer of the SPEED question expires", async () => {
        vi.mocked(gamePilot.announceTitle).mockReturnValue({ kind: "opened", question: QUESTION_OPEN, open: OPEN_QUESTION });
        vi.mocked(gamePilot.closeExpiredSpeedQuestion).mockReturnValue({ kind: "closed", question: SPEED_EXPIRED });

        const { adminMessages, buzzerMessages } = await expireTimerWithTwoBuzzers("trigger_title", 15_000);

        expect(gamePilot.closeExpiredSpeedQuestion).toHaveBeenCalledExactlyOnceWith(OPEN_QUESTION);
        expect(adminMessages).toEqual([QUESTION_OPEN_MESSAGE, TIMER_END_MESSAGE, SPEED_EXPIRED_SUMMARY_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([
            [QUESTION_OPEN_MESSAGE, TIMER_END_MESSAGE, playSound("TIMER_END"), { type: "question_result", correct_answer: "Pacifique", correct: false, points_earned: 0, cumulative_score: 45 }, playSound("WRONG_ANSWER"), GAME_STATE_SYNC],
            [QUESTION_OPEN_MESSAGE, TIMER_END_MESSAGE, playSound("TIMER_END"), { type: "question_result", correct_answer: "Pacifique", correct: false, points_earned: 0, cumulative_score: 25 }, playSound("WRONG_ANSWER"), GAME_STATE_SYNC]
        ]);
    });
    it("US-012/CA-10, US-018/CA-6 sends timer_end, TIMER_END and the results to the buzzers alone when the admin has left before the timer of the SPEED question expires", async () => {
        vi.mocked(gamePilot.announceTitle).mockReturnValue({ kind: "opened", question: QUESTION_OPEN, open: OPEN_QUESTION });
        vi.mocked(gamePilot.closeExpiredSpeedQuestion).mockReturnValue({ kind: "closed", question: SPEED_EXPIRED });

        const received = await expireTimerAfterTheAdminLeft("trigger_title", 15_000);

        expect(received).toEqual([QUESTION_OPEN_MESSAGE, TIMER_END_MESSAGE, playSound("TIMER_END"), { type: "question_result", correct_answer: "Pacifique", correct: false, points_earned: 0, cumulative_score: 45 }, playSound("WRONG_ANSWER"), GAME_STATE_SYNC]);
    });
    it("US-012/CA-10 sends no timer_end when the pilot does not close the question the timer expired for", async () => {
        vi.mocked(gamePilot.announceTitle).mockReturnValue({ kind: "opened", question: QUESTION_OPEN, open: OPEN_QUESTION });
        vi.mocked(gamePilot.closeExpiredSpeedQuestion).mockReturnValue({ kind: "invalid_state" });

        const { adminMessages, buzzerMessages } = await expireTimerWithTwoBuzzers("trigger_title", 15_000);

        expect(adminMessages).toEqual([QUESTION_OPEN_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[QUESTION_OPEN_MESSAGE, GAME_STATE_SYNC], [QUESTION_OPEN_MESSAGE, GAME_STATE_SYNC]]);
    });
    it("US-012/decision #150 reports an internal error, sends no timer_end and keeps every connection open when the pilot throws while closing the question the timer expired for", async () => {
        vi.mocked(gamePilot.announceTitle).mockReturnValue({ kind: "opened", question: QUESTION_OPEN, open: OPEN_QUESTION });
        vi.mocked(gamePilot.closeExpiredSpeedQuestion).mockImplementation(() => { throw new Error("the game cannot be written"); });

        const { adminMessages, buzzerMessages } = await expireTimerWithTwoBuzzers("trigger_title", 15_000);

        expect(mockWsEventReporter.internalError).toHaveBeenCalledExactlyOnceWith("127.0.0.1");
        expect(adminMessages).toEqual([QUESTION_OPEN_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[QUESTION_OPEN_MESSAGE, GAME_STATE_SYNC], [QUESTION_OPEN_MESSAGE, GAME_STATE_SYNC]]);
    });
    it("US-011/CA-36 sends an INTERNAL_ERROR error to the admin alone, keeps every socket open and reports the game in error, when the pilot puts the game in IN_ERROR on trigger_correction", async () => {
        vi.mocked(gamePilot.correctQuestion).mockImplementation(() => { throw new GameInErrorError(GAME_ID, new Error("SQLITE_IOERR: disk I/O error")); });

        const { adminMessages, buzzerMessages } = await sendWithTwoBuzzers("admin", { type: "trigger_correction" });

        // The admin sends its request right behind its trigger: the error and the state may come in either order.
        expect(adminMessages).toHaveLength(2);
        expect(adminMessages).toEqual(expect.arrayContaining([INTERNAL_ERROR_MESSAGE, GAME_STATE_SYNC]));
        expect(buzzerMessages).toEqual([[GAME_STATE_SYNC], [GAME_STATE_SYNC]]);
        expect(mockWsEventReporter.gameInError).toHaveBeenCalledExactlyOnceWith({ game_id: GAME_ID, cause: "SQLITE_IOERR: disk I/O error" });
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it("US-011/CA-36 cancels the timer of the question when the game is put in IN_ERROR, so that no timer_end follows", async () => {
        const timerCancel = vi.fn();
        const { admin } = await revealChoicesThenCorrect(() => { throw new GameInErrorError(GAME_ID, new Error("SQLITE_IOERR")); }, timerCancel);

        expect(timerCancel).toHaveBeenCalledOnce();
        admin.close();
    });
    it("US-011/CA-36 reports the admin that it could not tell the game in error to, and closes nothing, when the socket of the admin throws", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        vi.mocked(gamePilot.correctQuestion).mockImplementation(() => { throw new GameInErrorError(GAME_ID, new Error("SQLITE_IOERR")); });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const hubSocket = (registry.admin() as { ws: WebSocket }).ws;
        const send = hubSocket.send.bind(hubSocket) as (data: string) => void;
        vi.spyOn(hubSocket, "send").mockImplementation((data: unknown) => {
            if (String(data).includes("INTERNAL_ERROR")) {
                throw new Error("socket broken");
            }
            send(String(data));
        });
        const reception = receiveUntil(admin, "game_state_sync");

        admin.send(JSON.stringify({ type: "trigger_correction" }));
        admin.send(JSON.stringify({ type: "request_game_state" }));
        await reception;

        expect(mockWsEventReporter.broadcastSendFailed).toHaveBeenCalledExactlyOnceWith({ message_type: "error", username: "user of token-A", error: "socket broken" });
        expect(mockWsEventReporter.gameInError).toHaveBeenCalledOnce();
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
        admin.close();
    });
    it("US-012/CA-30 sends an INTERNAL_ERROR error to the admin, and nothing to any buzzer, when the pilot puts the game in IN_ERROR on the buzz of a buzzer", async () => {
        vi.mocked(gamePilot.buzz).mockImplementation(() => { throw new GameInErrorError(GAME_ID, new Error("SQLITE_IOERR")); });

        const { adminMessages, buzzerMessages } = await sendWithTwoBuzzers("buzzer", { type: "buzz" });

        expect(adminMessages).toEqual([INTERNAL_ERROR_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[GAME_STATE_SYNC], [GAME_STATE_SYNC]]);
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it("US-012/CA-30 sends an INTERNAL_ERROR error to the admin, and nothing to any buzzer, when the pilot puts the game in IN_ERROR as the timer of the SPEED question expires", async () => {
        vi.mocked(gamePilot.announceTitle).mockReturnValue({ kind: "opened", question: QUESTION_OPEN, open: OPEN_QUESTION });
        vi.mocked(gamePilot.closeExpiredSpeedQuestion).mockImplementation(() => { throw new GameInErrorError(GAME_ID, new Error("SQLITE_IOERR")); });

        const { adminMessages, buzzerMessages } = await expireTimerWithTwoBuzzers("trigger_title", 15_000);

        expect(adminMessages).toEqual([QUESTION_OPEN_MESSAGE, INTERNAL_ERROR_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[QUESTION_OPEN_MESSAGE, GAME_STATE_SYNC], [QUESTION_OPEN_MESSAGE, GAME_STATE_SYNC]]);
        expect(mockWsEventReporter.gameInError).toHaveBeenCalledOnce();
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it("US-012/CA-8 sends a NO_MORE_QUESTIONS error to the admin alone, and starts no timer, when the pilot says that the quiz has no question left", async () => {
        const outcome = await triggerTitleWithTwoBuzzers({ kind: "no_more_questions" });

        expectRefusedToTheAdminAlone(outcome, NO_MORE_QUESTIONS_MESSAGE);
        expect(delaysScheduled()).toEqual([AUTH_TIMEOUT_MS, AUTH_TIMEOUT_MS, AUTH_TIMEOUT_MS]);
    });
    it("US-011/CA-6 and CA-7 sends an INVALID_STATE error to the admin alone when the pilot refuses the title", async () => {
        const outcome = triggerTitleWithTwoBuzzers({ kind: "invalid_state" });

        expectRefusedToTheAdminAlone(await outcome);
    });
    it("US-019/CA-14 sends the state of the pilot with the usernames of the buzzers connected to the buzzer that asks for it as well", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        const state = { game_id: gameIdOf("g1"), status: "OPEN" as const, question_index: 1, quiz_id: quizIdOf("q1"), participants: [{ order: 1, name: "Alice", cumulative_score: 5, buzzer_username: "user of token-B" }] };
        vi.mocked(gamePilot.gameState).mockResolvedValue(state);
        const { client: buzzer } = await connectAuthenticated(port, "token-B");
        const gameState = waitForMessage(buzzer, "game_state_sync");
        buzzer.send(JSON.stringify({ type: "request_game_state" }));
        await expect(gameState).resolves.toEqual({ type: "game_state_sync", ...state, connected_buzzers: ["user of token-B"] });
        buzzer.close();
    });
    it.each([
        { role: "admin", token: "token-A", userRole: UserRole.ADMIN, reader: "adminGameState" as const, status: "COMPLETED" as const },
        { role: "buzzer", token: "token-B", userRole: UserRole.PLAYER, reader: "gameState" as const, status: "OPEN" as const }
    ])("US-019/CA-24 reports as information the game state sync sent to the $role, with the game and the status that its own reader gave", async ({ token, userRole, reader, status }) => {
        acceptAnyToken({ [token]: userRole });
        const state = { game_id: gameIdOf(reader), status, question_index: 1, quiz_id: quizIdOf("q1"), participants: [{ order: 1, name: "Alice", cumulative_score: 5, buzzer_username: null }] };
        vi.mocked(gamePilot[reader]).mockResolvedValue(state);
        const { client } = await connectAuthenticated(port, token);
        vi.mocked(mockWsEventReporter.gameStateSyncSent).mockClear();
        await requestGameState(client);
        expect(mockWsEventReporter.gameStateSyncSent).toHaveBeenCalledExactlyOnceWith({ game_id: gameIdOf(reader), status });
        client.close();
    });
    it("US-019/CA-24 reports the game state sync once it is sent, not before", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        vi.mocked(gamePilot.adminGameState).mockResolvedValue({ game_id: gameIdOf("g1"), status: "OPEN", question_index: 1, quiz_id: quizIdOf("q1"), participants: [] });
        const { client } = await connectAuthenticated(port, "token-A");
        vi.mocked(mockWsEventReporter.gameStateSyncSent).mockClear();

        const sentFirst = await sentBeforeReported("game_state_sync", mockWsEventReporter.gameStateSyncSent as Mock, () => requestGameState(client));

        expect(sentFirst).toBe(true);
        client.close();
    });
    it("US-019/CA-24 does not report a game state sync when there is no game in progress to name", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        await requestGameState(admin);
        expect(mockWsEventReporter.gameStateSyncSent).not.toHaveBeenCalled();
        admin.close();
    });
    it("US-019/CA-15 sends the admin that asks for it the state that adminGameState gives, the ranking of a finished game included, and does not read the game in progress", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        const state = {
            game_id: gameIdOf("g1"), status: "COMPLETED" as const, question_index: 1, quiz_id: quizIdOf("q1"), participants: [{ order: 1, name: "Alice", cumulative_score: 5, buzzer_username: null }],
            ranking: [{ rank: 1, participant_name: "Alice", cumulative_score: 5, total_time_ms: 4000 }]
        };
        vi.mocked(gamePilot.adminGameState).mockResolvedValue(state);
        const { client: admin } = await connectAuthenticated(port, "token-A");
        vi.mocked(gamePilot.adminGameState).mockClear();
        await expect(requestGameState(admin)).resolves.toMatchObject({ type: "game_state_sync", ...state });
        expect(gamePilot.adminGameState).toHaveBeenCalledOnce();
        expect(gamePilot.gameState).not.toHaveBeenCalled();
        admin.close();
    });
    it("US-019/CA-20 never reads the state of the last game for a buzzer that asks for it, nor for a buzzer that authenticates", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.adminGameState).mockResolvedValue({ game_id: gameIdOf("g1"), status: "COMPLETED", question_index: 1, quiz_id: quizIdOf("q1"), participants: [], ranking: [] });
        const { client: buzzer } = await connectAuthenticated(port, "token-B");
        await expect(requestGameState(buzzer)).resolves.toEqual({ type: "game_state_sync", connected_buzzers: ["user of token-B"] });
        expect(gamePilot.adminGameState).not.toHaveBeenCalled();
        buzzer.close();
    });
    it("US-022/CA-24 gives the same correlation id to the lines written before and after an await of the treatment of one message", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        vi.mocked(gamePilot.adminGameState).mockResolvedValue({ game_id: gameIdOf("g1"), status: "OPEN", question_index: 0, quiz_id: quizIdOf("q1"), participants: [] });
        const ids: Record<string, string | undefined> = {};
        vi.mocked(mockWsEventReporter.connected).mockImplementation(() => { ids.connected = currentCorrelationId(); });
        vi.mocked(mockWsEventReporter.gameStateSyncSent).mockImplementation(() => { ids.gameStateSyncSent = currentCorrelationId(); });
        vi.mocked(mockWsEventReporter.authenticated).mockImplementation(() => { ids.authenticated = currentCorrelationId(); });
        const admin = new WebSocket(`wss://localhost:${port}/ws`);
        admin.once('open', () => admin.send(JSON.stringify({ type: "auth", token: "token-A" })));
        await vi.waitFor(() => expect(mockWsEventReporter.gameStateSyncSent).toHaveBeenCalled());
        expect(ids).toEqual({ connected: undefined, authenticated: "first-message", gameStateSyncSent: "first-message" });
        admin.close();
    });
    it("US-019/CA-15 sends the admin that authenticates the state that adminGameState gives, right after auth_success", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        const state = { game_id: gameIdOf("g1"), status: "IN_ERROR" as const, question_index: 1, quiz_id: quizIdOf("q1"), participants: [{ order: 1, name: "Alice", cumulative_score: 5, buzzer_username: null }] };
        vi.mocked(gamePilot.adminGameState).mockResolvedValue(state);
        const admin = new WebSocket(`wss://localhost:${port}/ws`);
        const received: { type: string }[] = [];
        admin.on('message', (data) => received.push(parseJson<{ type: string }>(rawDataToString(data))));
        admin.once('open', () => admin.send(JSON.stringify({ type: "auth", token: "token-A" })));
        await vi.waitFor(() => expect(received.length).toBeGreaterThanOrEqual(2));
        expect(received.slice(0, 2).map(message => message.type)).toEqual(["auth_success", "game_state_sync"]);
        expect(received[1]).toMatchObject({ ...state });
        expect(gamePilot.gameState).not.toHaveBeenCalled();
        admin.close();
    });
    it("US-019/CA-17 and CA-18 sends the buzzer that authenticates what the pilot says of the game for its subject, as game_resumed right after auth_success", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.resumptionOf).mockReturnValue({ game_id: gameIdOf("g1"), resumption: { question_index: 3, cumulative_score: 25, status: "QUESTION_OPEN", participant_name: "Alice" } });

        const buzzer = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(buzzer.messages.length).toBeGreaterThanOrEqual(2));

        expect(buzzer.messages.slice(0, 2)).toEqual([expect.objectContaining({ type: "auth_success" }), { type: "game_resumed", question_index: 3, cumulative_score: 25, status: "QUESTION_OPEN", participant_name: "Alice" }]);
        expect(gamePilot.resumptionOf).toHaveBeenCalledExactlyOnceWith("token-B");
        buzzer.client.close();
    });
    it("US-019/CA-25 reports as information each game_resumed sent to a buzzer, with the game that the pilot names and the username of the buzzer", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.resumptionOf).mockReturnValue({ game_id: gameIdOf("g7"), resumption: { question_index: 3, cumulative_score: 25, status: "QUESTION_OPEN", participant_name: "Alice" } });

        const buzzer = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(buzzer.messages.map(message => message.type)).toContain("game_resumed"));

        expect(mockWsEventReporter.gameResumedSent).toHaveBeenCalledExactlyOnceWith({ game_id: gameIdOf("g7"), username: "user of token-B" });
        buzzer.client.close();
    });
    it("US-019/CA-25 reports the game resumption once game_resumed is sent, not before", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.resumptionOf).mockReturnValue({ game_id: gameIdOf("g7"), resumption: { question_index: 3, cumulative_score: 25, status: "QUESTION_OPEN", participant_name: "Alice" } });

        const sentFirst = await sentBeforeReported("game_resumed", mockWsEventReporter.gameResumedSent as Mock, async () => {
            const buzzer = authenticateLogging(port, "token-B");
            await vi.waitFor(() => expect(buzzer.messages.map(message => message.type)).toContain("game_resumed"));
            buzzer.client.close();
        });

        expect(sentFirst).toBe(true);
    });
    it("US-019/CA-25 reports no game resumption when the pilot has nothing to say of the game", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.resumptionOf).mockReturnValue(undefined);
        const { client: buzzer, messages } = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(messages.map(message => message.type)).toEqual(["auth_success"]));
        await requestGameState(buzzer);

        expect(mockWsEventReporter.gameResumedSent).not.toHaveBeenCalled();
        closeAll(buzzer);
    });
    it("US-019/CA-25 reports the game resumption once, for the authentication of the buzzer and not for its renewal, and none for the admin", async () => {
        acceptRenewableTokens({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.resumptionOf).mockReturnValue({ game_id: gameIdOf("g7"), resumption: { question_index: 0, cumulative_score: 0, status: "OPEN", participant_name: "Alice" } });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const { client: buzzer, messages } = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(messages.map(message => message.type)).toEqual(["auth_success", "game_resumed"]));
        buzzer.send(JSON.stringify({ type: "auth_refresh", token: "token-B+renewed" }));
        await vi.waitFor(() => expect(messages).toHaveLength(3));

        expect(mockWsEventReporter.gameResumedSent).toHaveBeenCalledExactlyOnceWith({ game_id: gameIdOf("g7"), username: "user of token-B" });
        closeAll(admin, buzzer);
    });
    it("US-019/CA-27 and CA-40 sends the buzzer that authenticates the replay that the pilot gives for its subject, in its order, right after game_resumed, and reports the resumption only, no replay", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.resumptionOf).mockReturnValue({ game_id: gameIdOf("g1"), resumption: { question_index: 2, cumulative_score: 25, status: "QUESTION_OPEN", participant_name: "Alice" } });
        vi.mocked(gamePilot.replayOf).mockReturnValue([{ type: "question_title", ...QUESTION_TITLE }, { type: "answer_received" }]);

        const buzzer = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(buzzer.messages.length).toBeGreaterThanOrEqual(4));

        expect(buzzer.messages.slice(1, 4)).toEqual([{ type: "game_resumed", question_index: 2, cumulative_score: 25, status: "QUESTION_OPEN", participant_name: "Alice" }, QUESTION_TITLE_MESSAGE, { type: "answer_received" }]);
        expect(gamePilot.replayOf).toHaveBeenCalledExactlyOnceWith("token-B");
        expect(Object.keys(mockWsEventReporter).filter(event => vi.mocked(mockWsEventReporter[event as keyof typeof mockWsEventReporter]).mock.calls.length > 0)).toEqual(["connected", "authenticated", "gameResumedSent"]);
        buzzer.client.close();
    });
    it("US-019/CA-41 and CA-47 sends the buzzer that authenticates the question_media of the media that the pilot replays, with the URL of its file, right after game_resumed, and reports no media sent", async () => {
        resumeWithAnImageToReplay();

        const buzzer = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(buzzer.messages.length).toBeGreaterThanOrEqual(3));

        expect(buzzer.messages.slice(1, 3)).toEqual([
            { type: "game_resumed", question_index: 2, cumulative_score: 25, status: "OPEN", participant_name: "Alice" }, { type: "question_media", question_index: 2, media: "image", url: MEDIA_BASE_URL + IMAGE_PATH }
        ]);
        expect(mockWsEventReporter.questionMediaSent).not.toHaveBeenCalled();
        buzzer.client.close();
    });
    it("US-016/CA-51 writes the address of the hub as it is at each replay of the media, when the box changes it between two reconnections of the buzzer", async () => {
        resumeWithAnImageToReplay();
        const first = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(first.messages.length).toBeGreaterThanOrEqual(3));
        first.client.close();
        mediaBaseUrlNow = MOVED_MEDIA_BASE_URL;

        const second = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(second.messages.length).toBeGreaterThanOrEqual(3));

        expect(second.messages[2]).toEqual({ type: "question_media", question_index: 2, media: "image", url: MOVED_MEDIA_BASE_URL + IMAGE_PATH });
        second.client.close();
    });
    it("US-019/CA-27 and CA-41 replays nothing to a buzzer that is sent no game_resumed, whatever the pilot would replay, the media included", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.resumptionOf).mockReturnValue(undefined);
        vi.mocked(gamePilot.replayOf).mockReturnValue([{ type: "answer_received" }]);
        vi.mocked(gamePilot.mediaToReplay).mockReturnValue({ question_index: 0, media: "sound", path: AUDIO_PATH });

        const buzzer = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(buzzer.messages.length).toBeGreaterThanOrEqual(1));
        await requestGameState(buzzer.client);

        expect(buzzer.messages.map(message => message.type)).toEqual(["auth_success", "game_state_sync"]);
        buzzer.client.close();
    });
    it("US-019/CA-54 sends the buzzer that authenticates the game_completed that the pilot replays, right after auth_success, with no game_resumed and none reported, and no media", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.resumptionOf).mockReturnValue(undefined);
        vi.mocked(gamePilot.completionReplay).mockResolvedValue({ type: "game_completed", ranking: FINAL_RANKING });
        vi.mocked(gamePilot.mediaToReplay).mockReturnValue({ question_index: 0, media: "sound", path: AUDIO_PATH });

        const buzzer = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(buzzer.messages.length).toBeGreaterThanOrEqual(2));
        await requestGameState(buzzer.client);

        expect(buzzer.messages.map(message => message.type)).toEqual(["auth_success", "game_completed", "game_state_sync"]);
        expect(buzzer.messages[1]).toEqual({ type: "game_completed", ranking: FINAL_RANKING });
        expect(mockWsEventReporter.gameResumedSent).not.toHaveBeenCalled();
        buzzer.client.close();
    });
    it("US-019/CA-54 asks the pilot for the final ranking only for a buzzer sent no game_resumed: not for the admin, not for a game in progress", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.completionReplay).mockResolvedValue({ type: "game_completed", ranking: FINAL_RANKING });
        const admin = authenticateLogging(port, "token-A");
        await vi.waitFor(() => expect(admin.messages.length).toBeGreaterThanOrEqual(1));
        vi.mocked(gamePilot.resumptionOf).mockReturnValue({ game_id: gameIdOf("g1"), resumption: { question_index: 0, cumulative_score: 0, status: "OPEN", participant_name: "Alice" } });
        const buzzer = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(buzzer.messages.length).toBeGreaterThanOrEqual(2));

        expect(gamePilot.completionReplay).not.toHaveBeenCalled();
        expect([...admin.messages, ...buzzer.messages].map(message => message.type)).not.toContain("game_completed");
        admin.client.close();
        buzzer.client.close();
    });
    it("US-019/CA-54 replays nothing again to a buzzer that renews its token", async () => {
        acceptRenewableTokens({ "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.resumptionOf).mockReturnValue(undefined);
        vi.mocked(gamePilot.completionReplay).mockResolvedValue({ type: "game_completed", ranking: FINAL_RANKING });
        const buzzer = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(buzzer.messages.map(message => message.type)).toEqual(["auth_success", "game_completed"]));

        buzzer.client.send(JSON.stringify({ type: "auth_refresh", token: "token-B+renewed" }));
        await vi.waitFor(() => expect(buzzer.messages).toHaveLength(3));

        expect(buzzer.messages.map(message => message.type)).toEqual(["auth_success", "game_completed", "auth_success"]);
        expect(gamePilot.completionReplay).toHaveBeenCalledOnce();
        buzzer.client.close();
    });
    it("US-019/CA-27 and CA-46 replays nothing to the admin and does not read the replay for it, the media included", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        vi.mocked(gamePilot.resumptionOf).mockReturnValue({ game_id: gameIdOf("g1"), resumption: { question_index: 2, cumulative_score: 0, status: "QUESTION_OPEN", participant_name: "Alice" } });
        vi.mocked(gamePilot.replayOf).mockReturnValue([{ type: "answer_received" }]);
        vi.mocked(gamePilot.mediaToReplay).mockReturnValue({ question_index: 2, media: "image", path: IMAGE_PATH });

        const admin = authenticateLogging(port, "token-A");
        await vi.waitFor(() => expect(admin.messages.length).toBeGreaterThanOrEqual(1));
        await requestGameState(admin.client);

        expect(admin.messages.map(message => message.type)).not.toContain("answer_received");
        expect(admin.messages.map(message => message.type)).not.toContain("question_media");
        expect(gamePilot.replayOf).not.toHaveBeenCalled();
        expect(gamePilot.mediaToReplay).not.toHaveBeenCalled();
        admin.client.close();
    });
    it("US-019/CA-16 and CA-20 sends the buzzer nothing but auth_success when the pilot has nothing to say of the game", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.resumptionOf).mockReturnValue(undefined);

        const buzzer = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(buzzer.messages.length).toBeGreaterThanOrEqual(1));
        const barrier = await connectAuthenticated(port, "token-D");

        expect(buzzer.messages.map(message => message.type)).toEqual(["auth_success"]);
        closeAll(buzzer.client, barrier.client);
    });
    it("US-019/CA-17 sends the admin no game_resumed and does not read the resumption of the game for it", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.resumptionOf).mockReturnValue({ game_id: gameIdOf("g1"), resumption: { question_index: 0, cumulative_score: 0, status: "OPEN", participant_name: "Alice" } });
        vi.mocked(gamePilot.adminGameState).mockResolvedValue({ game_id: gameIdOf("g1"), status: "OPEN", question_index: 0, quiz_id: quizIdOf("q1"), participants: [] });
        const admin = authenticateLogging(port, "token-A");
        await vi.waitFor(() => expect(admin.messages.some(message => message.type === "game_state_sync")).toBe(true));
        const buzzer = await connectAuthenticated(port, "token-B");
        await vi.waitFor(() => expect(admin.messages.some(message => message.type === "buzzer_connected")).toBe(true));

        expect(admin.messages.map(message => message.type)).toEqual(["auth_success", "game_state_sync", "buzzer_connected"]);
        expect(gamePilot.resumptionOf).toHaveBeenCalledExactlyOnceWith("token-B");
        closeAll(admin.client, buzzer.client);
    });
    it("US-009/CA-27 tells the admin nothing of its own connection: buzzer_connected is for the arrival of a buzzer", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        const { client: admin, messages } = authenticateLogging(port, "token-A");
        await vi.waitFor(() => expect(messages.some(message => message.type === "auth_success")).toBe(true));

        await requestGameState(admin);

        expect(messages.map(message => message.type)).not.toContain("buzzer_connected");
        closeAll(admin);
    });
    it("US-009/CA-27 tells the admin nothing about a buzzer that is refused because the server is full, and reports no authentication for it", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER, "token-D": UserRole.PLAYER });
        mockWsRouteConfiguration.maxConnections = 1;
        const admin = authenticateLogging(port, "token-A");
        await vi.waitFor(() => expect(admin.messages.some(message => message.type === "auth_success")).toBe(true));
        const first = await connectAuthenticated(port, "token-B");
        await connectRefused(port, "token-D");
        admin.client.send(JSON.stringify({ type: "request_game_state" }));
        await vi.waitFor(() => expect(admin.messages.some(message => message.type === "game_state_sync")).toBe(true));

        expect(admin.messages.filter(message => message.type === "buzzer_connected").map(message => message.username)).toEqual(["user of token-B"]);
        expect(mockWsEventReporter.authenticated).toHaveBeenCalledTimes(2);
        closeAll(admin.client, first.client);
    });
    it("US-009/CA-13 and CA-28 tells the admin nothing when the replaced connection of a buzzer closes: the buzzer is still connected", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        const admin = await authenticatedLogging(port, "token-A");
        const replaced = await connectAuthenticated(port, "token-B");
        const replacedClosed = closeOf(replaced.client);
        const replacing = await connectAuthenticated(port, "token-B");
        await expect(replacedClosed).resolves.toEqual({ code: 4004, reason: "Session replaced." });

        await expect(disconnectionsToldOnceClosed(admin, replacing.client)).resolves.toEqual([{ type: "buzzer_disconnected", username: "user of token-B" }]);
        closeAll(admin.client);
    });
    it("US-009/CA-12 and CA-28 keeps the admin in its place, told of nothing, when a buzzer refused because the server is full closes", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER, "token-D": UserRole.PLAYER });
        mockWsRouteConfiguration.maxConnections = 1;
        const admin = await authenticatedLogging(port, "token-A");
        const first = await connectAuthenticated(port, "token-B");
        await connectRefused(port, "token-D");

        await expect(disconnectionsToldOnceClosed(admin, first.client)).resolves.toEqual([{ type: "buzzer_disconnected", username: "user of token-B" }]);
        closeAll(admin.client);
    });
    it("US-019/CA-17 sends game_resumed to no buzzer that is refused because the server is full", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER, "token-D": UserRole.PLAYER });
        vi.mocked(gamePilot.resumptionOf).mockReturnValue({ game_id: gameIdOf("g1"), resumption: { question_index: 0, cumulative_score: 0, status: "OPEN", participant_name: "Alice" } });
        mockWsRouteConfiguration.maxConnections = 1;
        const first = await connectAuthenticated(port, "token-B");

        await expect(connectRefused(port, "token-D")).resolves.toEqual({ code: 4005, reason: "Server is full." });
        expect(mockWsEventReporter.gameResumedSent).toHaveBeenCalledExactlyOnceWith({ game_id: gameIdOf("g1"), username: "user of token-B" });
        closeAll(first.client);
    });
    it.each([
        ["US-019/CA-17", "the game in progress", () => { vi.mocked(gamePilot.resumptionOf).mockImplementation(() => { throw new Error("the game cannot be read"); }); }],
        ["US-019/CA-40", "the replay of the question", () => {
            vi.mocked(gamePilot.resumptionOf).mockReturnValue({ game_id: gameIdOf("g1"), resumption: { question_index: 0, cumulative_score: 0, status: "QUESTION_TITLE", participant_name: "Alice" } });
            vi.mocked(gamePilot.replayOf).mockImplementation(() => { throw new Error("the question cannot be read"); });
        }],
        ["US-019/CA-54", "the final ranking of the game over", () => {
            vi.mocked(gamePilot.resumptionOf).mockReturnValue(undefined);
            vi.mocked(gamePilot.completionReplay).mockImplementation(() => { throw new Error("the ranking cannot be read"); });
        }],
        ["US-019/CA-48", "the media of the question to come", () => {
            vi.mocked(gamePilot.resumptionOf).mockReturnValue({ game_id: gameIdOf("g1"), resumption: { question_index: 0, cumulative_score: 0, status: "OPEN", participant_name: "Alice" } });
            vi.mocked(gamePilot.mediaToReplay).mockImplementation(() => { throw new Error("the media cannot be read"); });
        }]
    ])("%s closes the socket of the buzzer with 1011, sends it nothing and registers nobody when %s cannot be read on its authentication", async (_criteria, _read, failing) => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        failing();

        await expect(connectRefused(port, "token-B")).resolves.toEqual({ code: 1011, reason: "Internal server error." });

        expect(registry.players()).toEqual([]);
        expect(mockWsEventReporter.authenticated).not.toHaveBeenCalled();
        expect(mockWsEventReporter.internalError).toHaveBeenCalledExactlyOnceWith("127.0.0.1");
    });
    it("US-009/CA-24 closes the socket of the admin with 1011 and reports an internal error when the pilot rejects on request_game_state", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        vi.mocked(gamePilot.adminGameState).mockRejectedValue(new Error("the game cannot be read"));
        const closing = new Promise<{ code: number, reason: string }>(resolve => admin.once('close', (code, reason) => resolve({ code, reason: reason.toString() })));

        admin.send(JSON.stringify({ type: "request_game_state" }));

        await expect(closing).resolves.toEqual({ code: 1011, reason: "Internal server error." });
        expect(mockWsEventReporter.internalError).toHaveBeenCalledExactlyOnceWith("127.0.0.1");
    });
    it("US-019/CA-10 closes the socket of the admin with 1011 and reports an internal error when the pilot rejects on its authentication", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        vi.mocked(gamePilot.adminGameState).mockRejectedValue(new Error("the game cannot be read"));

        const admin = new WebSocket(`wss://localhost:${port}/ws`);
        const closing = new Promise<{ code: number, reason: string }>(resolve => admin.once('close', (code, reason) => resolve({ code, reason: reason.toString() })));
        admin.once('open', () => admin.send(JSON.stringify({ type: "auth", token: "token-A" })));

        await expect(closing).resolves.toEqual({ code: 1011, reason: "Internal server error." });

        expect(mockWsEventReporter.internalError).toHaveBeenCalledExactlyOnceWith("127.0.0.1");
    });
    it("US-009/CA-6 sends auth_success first to an admin whose game state is still being read when a buzzer connects", async () => {
        const { reading, admin } = await authenticateAdminWhileReading();
        const { client: buzzer } = await connectAuthenticated(port, "token-B");

        reading.resolve({ game_id: gameIdOf("g1"), status: "OPEN", question_index: 0, quiz_id: quizIdOf("q1"), participants: [] });
        await vi.waitFor(() => expect(admin.messages.some(message => message.type === "game_state_sync")).toBe(true));

        expect(admin.messages[0]?.type).toBe("auth_success");
        closeAll(admin.client, buzzer);
    });
    it("US-009/CA-6 tells a second admin nothing about the first admin whose game state is still being read when the second one authenticates", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-C": UserRole.ADMIN });
        const reading = deferred<GameState | undefined>();
        vi.mocked(gamePilot.adminGameState).mockReturnValueOnce(reading.promise).mockResolvedValue(undefined);
        const first = authenticateLogging(port, "token-A");
        await vi.waitFor(() => expect(gamePilot.adminGameState).toHaveBeenCalled());
        const second = authenticateLogging(port, "token-C");
        await vi.waitFor(() => expect(second.messages.some(message => message.type === "auth_success")).toBe(true));

        reading.resolve(undefined);
        await vi.waitFor(() => expect(mockWsEventReporter.authenticated).toHaveBeenCalledTimes(2));
        const barrier = await connectAuthenticated(port, "token-B");

        const announcedMessages = () => [...first.messages, ...second.messages].filter(message => message.type === "buzzer_connected");
        await vi.waitFor(() => expect(announcedMessages()).toHaveLength(1));

        const announced = announcedMessages().map(message => message.username);
        expect(announced).toEqual(["user of token-B"]);
        closeAll(first.client, second.client, barrier.client);
    });
    it("US-009/CA-6 reports no authentication and registers nobody when the admin closes its socket while its game state is being read", async () => {
        const { reading, admin } = await authenticateAdminWhileReading();
        const closed = new Promise(done => admin.client.once('close', done));
        admin.client.close();
        await closed;

        reading.resolve(undefined);
        const barrier = await connectAuthenticated(port, "token-B");

        expect(mockWsEventReporter.authenticated).toHaveBeenCalledOnce();
        expect(registry.admin()).toBeUndefined();
        closeAll(barrier.client);
    });
    it.each([
        ["US-021/CA-10", { type: "auth_refresh", token: "token-A+renewed" }],
        ["US-009/CA-22", { type: "request_game_state" }],
        ["US-009/CA-22", { type: "trigger_title" }]
    ])("%s ignores, as a message not permitted for a role not known yet, the message %j of an admin whose authentication is not over, and answers nothing", async (_ca, message) => {
        const { reading, admin } = await authenticateAdminWhileReading();

        admin.client.send(JSON.stringify(message));

        await vi.waitFor(() => expect(mockWsEventReporter.messageIgnored).toHaveBeenCalledExactlyOnceWith("127.0.0.1", "not_permitted_for_role"));
        reading.resolve(undefined);
        await vi.waitFor(() => expect(mockWsEventReporter.authenticated).toHaveBeenCalledOnce());
        expect(admin.messages.map(({ type }) => type)).toEqual(["auth_success"]);
        expect(mockWsEventReporter.tokenRefreshed).not.toHaveBeenCalled();
        admin.client.close();
    });
    it("US-009/CA-24 closes the socket of the admin with 1011 and reports an internal error when the pilot throws on trigger_title", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        vi.mocked(gamePilot.announceTitle).mockImplementation(() => { throw new Error("the game cannot be read"); });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const closing = new Promise<{ code: number, reason: string }>(resolve => admin.once('close', (code, reason) => resolve({ code, reason: reason.toString() })));

        admin.send(JSON.stringify({ type: "trigger_title" }));

        await expect(closing).resolves.toEqual({ code: 1011, reason: "Internal server error." });
        expect(mockWsEventReporter.internalError).toHaveBeenCalledExactlyOnceWith("127.0.0.1");
    });
    it("US-011/CA-9 and CA-10 sends question_choices to the admin and to every buzzer when the pilot reveals the choices of the question", async () => {
        const { adminMessages, buzzerMessages } = await triggerChoicesWithTwoBuzzers({ kind: "revealed", question: QUESTION_CHOICES, open: OPEN_QUESTION });

        expect(adminMessages).toEqual([QUESTION_CHOICES_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[QUESTION_CHOICES_MESSAGE, GAME_STATE_SYNC], [QUESTION_CHOICES_MESSAGE, GAME_STATE_SYNC]]);
        expect(gamePilot.revealChoices).toHaveBeenCalledOnce();
        expect(gamePilot.announceTitle).not.toHaveBeenCalled();
    });
    it("US-011/CA-13 sends an INVALID_STATE error to the admin alone, and starts no timer, when the pilot refuses the choices", async () => {
        const outcome = triggerChoicesWithTwoBuzzers({ kind: "invalid_state" });

        expectRefusedToTheAdminAlone(await outcome);
        expect(delaysScheduled()).toEqual([AUTH_TIMEOUT_MS, AUTH_TIMEOUT_MS, AUTH_TIMEOUT_MS]);
    });
    it("US-011/CA-9 starts a timer of the time limit of the question, in milliseconds, when the choices are revealed", async () => {
        await triggerChoicesWithTwoBuzzers({ kind: "revealed", question: { ...QUESTION_CHOICES, time_limit: 45 }, open: OPEN_QUESTION });

        expect(delaysScheduled()).toEqual([AUTH_TIMEOUT_MS, AUTH_TIMEOUT_MS, AUTH_TIMEOUT_MS, TICK_INTERVAL_MS, 45_000]);
    });
    it("US-011/CA-12, US-018/CA-6 sends timer_end to the admin, and timer_end then TIMER_END to every buzzer, when the timer of the question expires, after the choices", async () => {
        vi.mocked(gamePilot.revealChoices).mockReturnValue({ kind: "revealed", question: QUESTION_CHOICES, open: OPEN_QUESTION });

        const { adminMessages, buzzerMessages } = await expireTimerWithTwoBuzzers("trigger_choices", 20_000);

        expect(adminMessages).toEqual([QUESTION_CHOICES_MESSAGE, TIMER_END_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[QUESTION_CHOICES_MESSAGE, TIMER_END_MESSAGE, playSound("TIMER_END"), GAME_STATE_SYNC], [QUESTION_CHOICES_MESSAGE, TIMER_END_MESSAGE, playSound("TIMER_END"), GAME_STATE_SYNC]]);
    });
    it("decision #248, US-011/CA-12 sends timer_end to the admin and to the other buzzer, and reports the buzzer it could not be sent to, when the socket of a buzzer throws as the timer of the question expires", async () => {
        vi.mocked(gamePilot.revealChoices).mockReturnValue({ kind: "revealed", question: QUESTION_CHOICES, open: OPEN_QUESTION });

        const { adminMessages, buzzerMessages } = await expireTimerWithTwoBuzzers("trigger_choices", 20_000, ["token-B"]);

        expect(adminMessages).toEqual([QUESTION_CHOICES_MESSAGE, TIMER_END_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[QUESTION_CHOICES_MESSAGE], [QUESTION_CHOICES_MESSAGE, TIMER_END_MESSAGE, playSound("TIMER_END"), GAME_STATE_SYNC]]);
        expect(mockWsEventReporter.broadcastSendFailed).toHaveBeenCalledExactlyOnceWith({ message_type: "timer_end", username: "user of token-B", error: "socket broken" });
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it("decision #294, US-019/CA-49 closes with 1011 the socket of the buzzer that timer_end could not be sent to, and keeps the other buzzer connected", async () => {
        vi.mocked(gamePilot.revealChoices).mockReturnValue({ kind: "revealed", question: QUESTION_CHOICES, open: OPEN_QUESTION });

        const { closeCodes } = await expireTimerWithTwoBuzzers("trigger_choices", 20_000, ["token-B"]);

        expect(closeCodes).toEqual([1011, undefined]);
    });
    it("decision #294, US-019/CA-49 sends timer_end to the other buzzer and throws nothing when the socket of the buzzer that missed it throws as it is closed", async () => {
        vi.mocked(gamePilot.revealChoices).mockReturnValue({ kind: "revealed", question: QUESTION_CHOICES, open: OPEN_QUESTION });

        const closeAttempts: unknown[][] = [];
        const { buzzerMessages } = await triggerThenFireTimers("trigger_choices", async () => {
            await vi.waitFor(() => expect(delaysScheduled()).toContain(20_000));
            failNextSend(["token-B"]);
            const close = vi.spyOn((registry.buzzer(buzzerSubOf("token-B")) as { ws: WebSocket }).ws, "close").mockImplementation(() => { throw new Error("close broken"); });
            vi.mocked(mockScheduler.schedule).mock.calls.at(-1)?.[0]();
            closeAttempts.push(...close.mock.calls);
            close.mockRestore();
        });

        expect(closeAttempts).toEqual([[1011, "Internal server error."]]);
        expect(buzzerMessages[1]).toContainEqual(TIMER_END_MESSAGE);
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it("decision #294, US-019/CA-49 keeps the admin connected when timer_end could not be sent to it", async () => {
        vi.mocked(gamePilot.revealChoices).mockReturnValue({ kind: "revealed", question: QUESTION_CHOICES, open: OPEN_QUESTION });

        const { adminMessages, closeCodes } = await expireTimerWithTwoBuzzers("trigger_choices", 20_000, ["token-A"]);

        expect(adminMessages?.at(-1)).toEqual(GAME_STATE_SYNC);
        expect(closeCodes).toEqual([undefined, undefined]);
    });
    it("decision #294, US-019/CA-49 closes with 1011 the socket of the buzzer that a message sent to it alone could not be sent to", async () => {
        const { closeCodes } = await invalidateWithTwoBuzzers(REOPENED_WITHOUT_CHARLIE, ["token-C"], "buzz_invalidated");

        expect(closeCodes).toEqual([undefined, 1011]);
    });
    it("decision #294, US-019/CA-49 keeps the buzzer connected when a timer_tick could not be sent to it", async () => {
        vi.mocked(gamePilot.secondsLeft).mockReturnValue(10);
        vi.mocked(gamePilot.revealChoices).mockReturnValue({ kind: "revealed", question: QUESTION_CHOICES, open: OPEN_QUESTION });

        const { closeCodes } = await triggerThenFireTimers("trigger_choices", async () => {
            await vi.waitFor(() => expect(tickCallbacks()).toHaveLength(1));
            failNextSend(["token-B"], "timer_tick");
            tickCallbacks().at(0)?.();
        });

        expect(mockWsEventReporter.broadcastSendFailed).toHaveBeenCalledExactlyOnceWith({ message_type: "timer_tick", username: "user of token-B", error: "socket broken" });
        expect(closeCodes).toEqual([undefined, undefined]);
    });
    it("decision #248, US-011/CA-12 sends timer_end to every buzzer, and reports the admin it could not be sent to, when the socket of the admin throws as the timer of the question expires", async () => {
        vi.mocked(gamePilot.revealChoices).mockReturnValue({ kind: "revealed", question: QUESTION_CHOICES, open: OPEN_QUESTION });

        const { adminMessages, buzzerMessages } = await expireTimerWithTwoBuzzers("trigger_choices", 20_000, ["token-A"]);

        expect(adminMessages).toEqual([QUESTION_CHOICES_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[QUESTION_CHOICES_MESSAGE, TIMER_END_MESSAGE, playSound("TIMER_END"), GAME_STATE_SYNC], [QUESTION_CHOICES_MESSAGE, TIMER_END_MESSAGE, playSound("TIMER_END"), GAME_STATE_SYNC]]);
        expect(mockWsEventReporter.broadcastSendFailed).toHaveBeenCalledExactlyOnceWith({ message_type: "timer_end", username: "user of token-A", error: "socket broken" });
    });
    it("decision #248, US-016/CA-52 sends question_media to the admin and to the other buzzer, and reports the media reached by the buzzer alone that it was sent to, when the socket of a buzzer throws", async () => {
        const { adminMessages, buzzerMessages } = await triggerMediaWithTwoBuzzers("image", { kind: "found", question_index: 4, path: IMAGE_PATH }, ["token-B"]);

        const questionMedia = { type: "question_media", question_index: 4, media: "image", url: MEDIA_BASE_URL + IMAGE_PATH };
        expect(adminMessages).toEqual([questionMedia, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[], [questionMedia, GAME_STATE_SYNC]]);
        expect(mockWsEventReporter.broadcastSendFailed).toHaveBeenCalledExactlyOnceWith({ message_type: "question_media", username: "user of token-B", error: "socket broken" });
        expect(mockWsEventReporter.questionMediaSent).toHaveBeenCalledExactlyOnceWith({ question_index: 4, media: "image", targets_reached: 1 });
    });
    it("decision #248, US-016/CA-52 counts the two buzzers reached, not the admin, when the socket of the admin throws as the media is sent", async () => {
        const { buzzerMessages } = await triggerMediaWithTwoBuzzers("image", { kind: "found", question_index: 4, path: IMAGE_PATH }, ["token-A"]);

        const questionMedia = { type: "question_media", question_index: 4, media: "image", url: MEDIA_BASE_URL + IMAGE_PATH };
        expect(buzzerMessages).toEqual([[questionMedia, GAME_STATE_SYNC], [questionMedia, GAME_STATE_SYNC]]);
        expect(mockWsEventReporter.broadcastSendFailed).toHaveBeenCalledExactlyOnceWith({ message_type: "question_media", username: "user of token-A", error: "socket broken" });
        expect(mockWsEventReporter.questionMediaSent).toHaveBeenCalledExactlyOnceWith({ question_index: 4, media: "image", targets_reached: 2 });
    });
    it("US-009/CA-24 closes the socket of the admin with 1011 and reports an internal error when the pilot throws on trigger_choices", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        vi.mocked(gamePilot.revealChoices).mockImplementation(() => { throw new Error("the game cannot be read"); });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const closing = new Promise<{ code: number, reason: string }>(resolve => admin.once('close', (code, reason) => resolve({ code, reason: reason.toString() })));

        admin.send(JSON.stringify({ type: "trigger_choices" }));

        await expect(closing).resolves.toEqual({ code: 1011, reason: "Internal server error." });
        expect(mockWsEventReporter.internalError).toHaveBeenCalledExactlyOnceWith("127.0.0.1");
        expect(delaysScheduled()).toEqual([AUTH_TIMEOUT_MS]);
    });
    it("US-011/CA-12, US-018/CA-6 sends timer_end then TIMER_END to the buzzers alone when the admin has left before the timer expires", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.revealChoices).mockReturnValue({ kind: "revealed", question: QUESTION_CHOICES, open: OPEN_QUESTION });
        const { client: buzzer } = await connectAuthenticated(port, "token-B");
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const reception = receiveUntil(buzzer, "game_state_sync");
        admin.send(JSON.stringify({ type: "trigger_choices" }));
        await vi.waitFor(() => expect(delaysScheduled()).toContain(20_000));
        admin.close();
        await vi.waitFor(() => expect(registry.admin()).toBeUndefined());

        vi.mocked(mockScheduler.schedule).mock.calls.at(-1)?.[0]();
        buzzer.send(JSON.stringify({ type: "request_game_state" }));

        await expect(reception).resolves.toEqual([QUESTION_CHOICES_MESSAGE, TIMER_END_MESSAGE, playSound("TIMER_END"), GAME_STATE_SYNC]);
        buzzer.close();
    });
    it("US-012/CA-15 and CA-16, US-018/CA-1 and CA-2 sends buzz_accepted then BUZZ_PRESSED to the buzzer alone, and buzz_locked with its username and its participant then BUZZ_LOCKED to every other buzzer, and buzz_locked alone to the admin, when the pilot locks the question on its buzz", async () => {
        const { adminMessages, buzzerMessages } = await buzzWithTwoBuzzers(LOCKED_ON_CHARLIE);

        expect(gamePilot.buzz).toHaveBeenCalledExactlyOnceWith({ sub: "token-B", username: "user of token-B" });
        expect(adminMessages).toEqual([BUZZ_LOCKED_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[BUZZ_ACCEPTED_MESSAGE, playSound("BUZZ_PRESSED"), GAME_STATE_SYNC], [BUZZ_LOCKED_MESSAGE, playSound("BUZZ_LOCKED"), GAME_STATE_SYNC]]);
    });
    it("decision #310, US-012/CA-16, US-019/CA-49 sends buzz_locked to the other buzzer and to the admin, and closes with 1011 the socket of the buzzer, when that socket throws as buzz_accepted is sent", async () => {
        const { adminMessages, buzzerMessages, closeCodes } = await buzzWithTwoBuzzers(LOCKED_ON_CHARLIE, ["token-B"], "buzz_accepted");

        expect(adminMessages).toEqual([BUZZ_LOCKED_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[], [BUZZ_LOCKED_MESSAGE, playSound("BUZZ_LOCKED"), GAME_STATE_SYNC]]);
        expect(closeCodes).toEqual([1011, undefined]);
        expect(mockWsEventReporter.broadcastSendFailed).toHaveBeenCalledExactlyOnceWith({ message_type: "buzz_accepted", username: "user of token-B", error: "socket broken" });
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it("US-012/CA-14 reports the buzz received, with its game, its question, its participant and its time, when the pilot locks the question on it", async () => {
        await buzzWithTwoBuzzers(LOCKED_ON_CHARLIE);

        expect(mockWsEventReporter.buzzReceived).toHaveBeenCalledExactlyOnceWith({ game_id: GAME_ID, question_index: 2, participant_order: participantOrderOf(3), time_ms: 4100 });
        expect(mockWsEventReporter.buzzIgnored).not.toHaveBeenCalled();
    });
    it("US-012/CA-12 cancels the timer of the SPEED question when the pilot locks it on a buzz, so that no timer_end follows", async () => {
        const timerCancel = vi.fn();
        const { admin, buzzer } = await openSpeedQuestionThenBuzz(LOCKED_ON_CHARLIE, timerCancel);

        await vi.waitFor(() => expect(timerCancel).toHaveBeenCalledOnce());
        [admin, buzzer].forEach(client => client.close());
    });
    it("US-012/CA-17 and CA-18 reports the buzz ignored, with its reason, its game, its participant and the subject of the buzzer, and sends nothing to anyone, when the pilot ignores it", async () => {
        const { adminMessages, buzzerMessages } = await buzzWithTwoBuzzers(IGNORED_BUZZ);

        expect(mockWsEventReporter.buzzIgnored).toHaveBeenCalledExactlyOnceWith({ reason: "UNKNOWN_PARTICIPANT", game_id: GAME_ID, participant_order: null, sub: "token-B" });
        expect(mockWsEventReporter.buzzReceived).not.toHaveBeenCalled();
        expect(adminMessages).toEqual([GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[GAME_STATE_SYNC], [GAME_STATE_SYNC]]);
    });
    it("US-012/CA-12 keeps the timer of the SPEED question running when the pilot ignores a buzz", async () => {
        const timerCancel = vi.fn();
        const { admin, buzzer } = await openSpeedQuestionThenBuzz(IGNORED_BUZZ, timerCancel);
        const reception = receiveUntil(buzzer, "game_state_sync");
        buzzer.send(JSON.stringify({ type: "request_game_state" }));
        await reception;

        expect(timerCancel).not.toHaveBeenCalled();
        [admin, buzzer].forEach(client => client.close());
    });
    it("US-009/CA-24 closes the socket of the buzzer with 1011 and reports an internal error when the pilot throws on buzz", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.buzz).mockImplementation(() => { throw new Error("the game cannot be written"); });
        const { client: buzzer } = await connectAuthenticated(port, "token-B");
        const closing = new Promise<{ code: number, reason: string }>(resolve => buzzer.once('close', (code, reason) => resolve({ code, reason: reason.toString() })));

        buzzer.send(JSON.stringify({ type: "buzz" }));

        await expect(closing).resolves.toEqual({ code: 1011, reason: "Internal server error." });
        expect(mockWsEventReporter.internalError).toHaveBeenCalledExactlyOnceWith("127.0.0.1");
    });
    it("US-011/CA-14 to CA-16 sends answer_received to the buzzer alone and player_answered to the admin alone when the pilot records the answer of a buzzer", async () => {
        const { adminMessages, buzzerMessages } = await answerWithTwoBuzzers(RECORDED_ANSWER);

        expect(adminMessages).toEqual([PLAYER_ANSWERED_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[ANSWER_RECEIVED_MESSAGE, GAME_STATE_SYNC], [GAME_STATE_SYNC]]);
        expect(gamePilot.recordAnswer).toHaveBeenCalledExactlyOnceWith("token-B", "A");
    });
    it("decision #310, US-011/CA-16, US-019/CA-49 sends player_answered to the admin, and closes with 1011 the socket of the buzzer, when that socket throws as answer_received is sent", async () => {
        const { adminMessages, buzzerMessages, closeCodes } = await answerWithTwoBuzzers(RECORDED_ANSWER, "A", ["token-B"], "answer_received");

        expect(adminMessages).toEqual([PLAYER_ANSWERED_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[], [GAME_STATE_SYNC]]);
        expect(closeCodes).toEqual([1011, undefined]);
        expect(mockWsEventReporter.broadcastSendFailed).toHaveBeenCalledExactlyOnceWith({ message_type: "answer_received", username: "user of token-B", error: "socket broken" });
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it("US-011/CA-17 sends all_answered to the admin alone, after player_answered, when the pilot says that every required player has answered", async () => {
        vi.mocked(gamePilot.announceAllAnswered).mockReturnValue(true);

        const { adminMessages, buzzerMessages } = await answerWithTwoBuzzers(RECORDED_ANSWER);

        expect(adminMessages).toEqual([PLAYER_ANSWERED_MESSAGE, ALL_ANSWERED_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[ANSWER_RECEIVED_MESSAGE, GAME_STATE_SYNC], [GAME_STATE_SYNC]]);
    });
    it("decision #248, US-011/CA-25 sends the other results and the summary, and reports the buzzer it could not send its result to, when the socket of that buzzer throws as the question is corrected", async () => {
        const { adminMessages, buzzerMessages } = await triggerCorrectionWithTwoBuzzers(correctionOf({ results: [ALICE_RIGHT_ON_TOKEN_B] }), ["token-B"], "question_result");

        expect(adminMessages).toEqual([expect.objectContaining({ type: "question_result_summary" }), GAME_STATE_SYNC]);
        expect(buzzerMessages[0]).toEqual([]);
        expect(mockWsEventReporter.broadcastSendFailed).toHaveBeenCalledExactlyOnceWith({ message_type: "question_result", username: "user of token-B", error: "socket broken" });
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it("decision #248, US-011/CA-26 sends the results to the buzzers, keeps the admin connected and reports the summary it could not send, when the socket of the admin throws as the question is corrected", async () => {
        const { adminMessages, buzzerMessages } = await triggerCorrectionWithTwoBuzzers(correctionOf({ results: [ALICE_RIGHT_ON_TOKEN_B] }), ["token-A"], "question_result_summary");

        expect(adminMessages).toEqual([GAME_STATE_SYNC]);
        expect(buzzerMessages[0]).toContainEqual(playSound("CORRECT_ANSWER"));
        expect(mockWsEventReporter.broadcastSendFailed).toHaveBeenCalledExactlyOnceWith({ message_type: "question_result_summary", username: "user of token-A", error: "socket broken" });
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it("decision #248, US-012/CA-32 keeps the admin connected and reports the summary it could not send, when the socket of the admin throws as the answer is validated", async () => {
        const { adminMessages, buzzerMessages } = await validateWithTwoBuzzers({ kind: "validated", question: SPEED_WON_BY_CHARLIE }, ["token-A"], "question_result_summary");

        expect(adminMessages).toEqual([GAME_STATE_SYNC]);
        expect(buzzerMessages[1]).toContainEqual(playSound("CORRECT_ANSWER"));
        expect(mockWsEventReporter.broadcastSendFailed).toHaveBeenCalledExactlyOnceWith({ message_type: "question_result_summary", username: "user of token-A", error: "socket broken" });
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it("decision #248, US-012/CA-25 keeps the admin connected and reports the summary it could not send, when the socket of the admin throws as the invalidation closes the question", async () => {
        const { adminMessages } = await invalidateWithTwoBuzzers({ kind: "closed", invalidated_sub: buzzerSubOf("token-C"), question: SPEED_WON_BY_CHARLIE }, ["token-A"], "question_result_summary");

        expect(adminMessages).toEqual([GAME_STATE_SYNC]);
        expect(mockWsEventReporter.broadcastSendFailed).toHaveBeenCalledExactlyOnceWith({ message_type: "question_result_summary", username: "user of token-A", error: "socket broken" });
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it("decision #248, US-012/CA-10 sends the results to the buzzers and reports the summary it could not send, when the socket of the admin throws as the timer of the SPEED question expires", async () => {
        vi.mocked(gamePilot.announceTitle).mockReturnValue({ kind: "opened", question: QUESTION_OPEN, open: OPEN_QUESTION });
        vi.mocked(gamePilot.closeExpiredSpeedQuestion).mockReturnValue({ kind: "closed", question: SPEED_EXPIRED });

        const { adminMessages, buzzerMessages } = await expireTimerWithTwoBuzzers("trigger_title", 15_000, ["token-A"], "question_result_summary");

        expect(adminMessages).toEqual([QUESTION_OPEN_MESSAGE, TIMER_END_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages[0]).toContainEqual(playSound("WRONG_ANSWER"));
        expect(mockWsEventReporter.broadcastSendFailed).toHaveBeenCalledExactlyOnceWith({ message_type: "question_result_summary", username: "user of token-A", error: "socket broken" });
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it("decision #248, US-012/CA-23 sends buzz_unlocked and the sound of the invalidation, and reports the buzzer it could not send buzz_invalidated to, when the socket of that buzzer throws", async () => {
        const { adminMessages, buzzerMessages } = await invalidateWithTwoBuzzers(REOPENED_WITHOUT_CHARLIE, ["token-C"], "buzz_invalidated");

        expect(adminMessages).toEqual([BUZZ_UNLOCKED_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages[1]).toEqual([]);
        expect(mockWsEventReporter.broadcastSendFailed).toHaveBeenCalledExactlyOnceWith({ message_type: "buzz_invalidated", username: "user of token-C", error: "socket broken" });
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it("decision #248, US-011/CA-14 sends answer_received to the buzzer and reports player_answered, which it could not send, when the socket of the admin throws as an answer is recorded", async () => {
        const { adminMessages, buzzerMessages } = await answerWithTwoBuzzers(RECORDED_ANSWER, "A", ["token-A"], "player_answered");

        expect(adminMessages).toEqual([GAME_STATE_SYNC]);
        expect(buzzerMessages[0]).toEqual([ANSWER_RECEIVED_MESSAGE, GAME_STATE_SYNC]);
        expect(mockWsEventReporter.broadcastSendFailed).toHaveBeenCalledExactlyOnceWith({ message_type: "player_answered", username: "user of token-A", error: "socket broken" });
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it("decision #248, US-011/CA-17 reports all_answered, which it could not send, and keeps the admin connected, when the socket of the admin throws", async () => {
        vi.mocked(gamePilot.announceAllAnswered).mockReturnValue(true);

        const { adminMessages } = await answerWithTwoBuzzers(RECORDED_ANSWER, "A", ["token-A"], "all_answered");

        expect(adminMessages).toEqual([PLAYER_ANSWERED_MESSAGE, GAME_STATE_SYNC]);
        expect(mockWsEventReporter.broadcastSendFailed).toHaveBeenCalledExactlyOnceWith({ message_type: "all_answered", username: "user of token-A", error: "socket broken" });
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it("US-011/CA-17 and decision #134 sends all_answered to the admin alone when the pilot says so after a buzzer has disconnected", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER, "token-C": UserRole.PLAYER });
        const leaving = (await connectAuthenticated(port, "token-B")).client;
        const staying = (await connectAuthenticated(port, "token-C")).client;
        const { client: admin } = await connectAuthenticated(port, "token-A");
        vi.mocked(gamePilot.announceAllAnswered).mockClear().mockReturnValue(true);
        const adminReception = receiveUntil(admin, "game_state_sync");
        const stayingReception = receiveUntil(staying, "game_state_sync");

        leaving.close();
        await vi.waitFor(() => expect(registry.players()).toHaveLength(1));
        admin.send(JSON.stringify({ type: "request_game_state" }));
        staying.send(JSON.stringify({ type: "request_game_state" }));

        await expect(adminReception).resolves.toEqual([ALL_ANSWERED_MESSAGE, GAME_STATE_SYNC]);
        await expect(stayingReception).resolves.toEqual([GAME_STATE_SYNC]);
        expect(gamePilot.announceAllAnswered).toHaveBeenCalledOnce();
        [admin, staying].forEach(client => client.close());
    });
    it("US-009/CA-24 reports an internal error, and keeps the hub and the other connections up, when the pilot throws while a buzzer disconnects", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        const { client: leaving } = await connectAuthenticated(port, "token-B");
        const { client: admin } = await connectAuthenticated(port, "token-A");
        vi.mocked(gamePilot.announceAllAnswered).mockImplementation(() => { throw new Error("the game cannot be read"); });
        const reception = receiveUntil(admin, "game_state_sync");

        leaving.close();
        await vi.waitFor(() => expect(mockWsEventReporter.internalError).toHaveBeenCalledExactlyOnceWith("127.0.0.1"));
        admin.send(JSON.stringify({ type: "request_game_state" }));

        await expect(reception).resolves.toEqual([GAME_STATE_SYNC]);
        admin.close();
    });
    it("US-011/CA-17 and decision #134 sends all_answered to the admin alone when the pilot says so after a buzzer has connected, after the notice of its connection", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER, "token-C": UserRole.PLAYER });
        const waiting = (await connectAuthenticated(port, "token-C")).client;
        const { client: admin } = await connectAuthenticated(port, "token-A");
        vi.mocked(gamePilot.announceAllAnswered).mockClear().mockReturnValue(true);
        const adminNotices: string[] = [];
        admin.on('message', data => adminNotices.push(parseJson<{ type: string }>(rawDataToString(data)).type));
        const waitingReception = receiveUntil(waiting, "game_state_sync");

        const { client: returning } = await connectAuthenticated(port, "token-B");
        admin.send(JSON.stringify({ type: "request_game_state" }));
        waiting.send(JSON.stringify({ type: "request_game_state" }));
        await vi.waitFor(() => expect(adminNotices).toContain("game_state_sync"));

        expect(adminNotices).toEqual(["buzzer_connected", "all_answered", "game_state_sync"]);
        await expect(waitingReception).resolves.toEqual([GAME_STATE_SYNC]);
        expect(gamePilot.announceAllAnswered).toHaveBeenCalledOnce();
        [admin, waiting, returning].forEach(client => client.close());
    });
    it("US-011/CA-17 does not ask the pilot whether every required player has answered when the answer of a buzzer is ignored", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.recordAnswer).mockReturnValue({ kind: "ignored", reason: "DUPLICATE_ANSWER", game_id: GAME_ID, participant_order: participantOrderOf(2) });
        const { client: buzzer } = await connectAuthenticated(port, "token-B");
        const { client: admin } = await connectAuthenticated(port, "token-A");
        vi.mocked(gamePilot.announceAllAnswered).mockClear();
        const reception = receiveUntil(buzzer, "game_state_sync");

        buzzer.send(JSON.stringify({ type: "answer", value: "A" }));
        buzzer.send(JSON.stringify({ type: "request_game_state" }));
        await reception;

        expect(gamePilot.announceAllAnswered).not.toHaveBeenCalled();
        admin.close();
        buzzer.close();
    });
    it.each<AnswerIgnoredReason>(["INVALID_STATE", "UNKNOWN_PARTICIPANT", "INVALID_VALUE", "TIMER_EXPIRED", "DUPLICATE_ANSWER"])("US-011/CA-18 to CA-22 sends nothing to anyone and reports a warning when the pilot ignores the answer of a buzzer: %s", async (reason) => {
        const { adminMessages, buzzerMessages } = await answerWithTwoBuzzers({ kind: "ignored", reason, game_id: GAME_ID, participant_order: participantOrderOf(2) });

        expect(adminMessages).toEqual([GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[GAME_STATE_SYNC], [GAME_STATE_SYNC]]);
        expect(mockWsEventReporter.answerIgnored).toHaveBeenCalledExactlyOnceWith({ reason, game_id: GAME_ID, participant_order: participantOrderOf(2), sub: "token-B" });
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it("US-011/CA-21 tells the pilot, in the very call of the timer, that the question the timer was started for is over when its timer expires, and not before", async () => {
        await triggerChoicesWithTwoBuzzers({ kind: "revealed", question: QUESTION_CHOICES, open: OPEN_QUESTION });
        expect(gamePilot.expireQuestion).not.toHaveBeenCalled();

        vi.mocked(mockScheduler.schedule).mock.calls.at(-1)?.[0]();

        expect(gamePilot.expireQuestion).toHaveBeenCalledExactlyOnceWith(OPEN_QUESTION);
    });
    it("US-011/CA-12 sends no timer_end to anyone when the pilot says that the timer is not the one of the question open now: the game was deleted or moved on", async () => {
        vi.mocked(gamePilot.revealChoices).mockReturnValue({ kind: "revealed", question: QUESTION_CHOICES, open: OPEN_QUESTION });
        vi.mocked(gamePilot.expireQuestion).mockReturnValue(false);

        const { adminMessages, buzzerMessages } = await expireTimerWithTwoBuzzers("trigger_choices", 20_000);

        expect(adminMessages).toEqual([QUESTION_CHOICES_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[QUESTION_CHOICES_MESSAGE, GAME_STATE_SYNC], [QUESTION_CHOICES_MESSAGE, GAME_STATE_SYNC]]);
    });
    it("US-011/CA-12 reports an internal error, sends no timer_end and keeps every connection open when the pilot throws while the timer of the question expires", async () => {
        vi.mocked(gamePilot.revealChoices).mockReturnValue({ kind: "revealed", question: QUESTION_CHOICES, open: OPEN_QUESTION });
        vi.mocked(gamePilot.expireQuestion).mockImplementation(() => { throw new Error("the game cannot be read"); });

        const { adminMessages, buzzerMessages } = await expireTimerWithTwoBuzzers("trigger_choices", 20_000);

        expect(mockWsEventReporter.internalError).toHaveBeenCalledExactlyOnceWith("127.0.0.1");
        expect(adminMessages).toEqual([QUESTION_CHOICES_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[QUESTION_CHOICES_MESSAGE, GAME_STATE_SYNC], [QUESTION_CHOICES_MESSAGE, GAME_STATE_SYNC]]);
    });
    it("US-011/CA-14 and CA-17 sends answer_received to the buzzer, and fails nowhere, when the pilot records its answer while no admin is connected, and does not ask the pilot whether every required player has answered", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.recordAnswer).mockReturnValue(RECORDED_ANSWER);
        vi.mocked(gamePilot.announceAllAnswered).mockReturnValue(true);
        const { client: buzzer } = await connectAuthenticated(port, "token-B");
        const reception = receiveUntil(buzzer, "game_state_sync");

        buzzer.send(JSON.stringify({ type: "answer", value: "A" }));
        buzzer.send(JSON.stringify({ type: "request_game_state" }));

        await expect(reception).resolves.toEqual([ANSWER_RECEIVED_MESSAGE, GAME_STATE_SYNC]);
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
        expect(gamePilot.announceAllAnswered).not.toHaveBeenCalled();
        buzzer.close();
    });
    it.each<[string, object, unknown]>([
        ["a number", { type: "answer", value: 42 }, 42],
        ["null", { type: "answer", value: null }, null],
        ["no value", { type: "answer" }, undefined]
    ])("US-011/CA-20 hands the pilot the value of the answer as it was sent, whatever it is: %s", async (_description, message, expected) => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.recordAnswer).mockReturnValue({ kind: "ignored", reason: "INVALID_VALUE", game_id: GAME_ID, participant_order: participantOrderOf(2) });
        const { client: buzzer } = await connectAuthenticated(port, "token-B");
        const reception = receiveUntil(buzzer, "game_state_sync");

        buzzer.send(JSON.stringify(message));
        buzzer.send(JSON.stringify({ type: "request_game_state" }));

        await expect(reception).resolves.toEqual([GAME_STATE_SYNC]);
        expect(gamePilot.recordAnswer).toHaveBeenCalledExactlyOnceWith("token-B", expected);
        buzzer.close();
    });
    it("US-011/CA-24 and CA-27 reports the scores saved when the pilot corrects the question", async () => {
        await triggerCorrectionWithTwoBuzzers(QUESTION_CORRECTED);

        expect(gamePilot.correctQuestion).toHaveBeenCalledOnce();
        expect(mockWsEventReporter.scoresSaved).toHaveBeenCalledExactlyOnceWith({ game_id: GAME_ID, question_index: 2, participants_count: 3 });
    });
    it("US-011/CA-25, US-018/CA-4 sends each buzzer connected of a participant its own question_result then CORRECT_ANSWER, and nothing to a buzzer that is no participant of the game", async () => {
        const { buzzerMessages } = await triggerCorrectionWithTwoBuzzers(correctionOf({ results: [ALICE_RIGHT_ON_TOKEN_B, BOB_ON_A_BUZZER_GONE, CHARLIE_WITHOUT_BUZZER] }));

        expect(buzzerMessages).toEqual([
            [{ type: "question_result", correct_answer: "A", player_answer: "A", correct: true, points_earned: 10, cumulative_score: 45 }, playSound("CORRECT_ANSWER"), GAME_STATE_SYNC],
            [GAME_STATE_SYNC]
        ]);
    });
    it("US-011/CA-25, US-018/CA-5 sends a connected buzzer whose participant gave no answer a null answer, no right answer, 0 point and the score it had, then WRONG_ANSWER", async () => {
        const { buzzerMessages } = await triggerCorrectionWithTwoBuzzers(correctionOf({ results: [ALICE_RIGHT_ON_TOKEN_B, { ...CHARLIE_WITHOUT_BUZZER, participant_order: participantOrderOf(2), buzzer_sub: buzzerSubOf("token-C") }] }));

        expect(buzzerMessages[1]).toEqual([
            { type: "question_result", correct_answer: "A", player_answer: null, correct: false, points_earned: 0, cumulative_score: 15 },
            playSound("WRONG_ANSWER"),
            GAME_STATE_SYNC
        ]);
    });
    it("US-011/CA-26 sends the admin alone the question_result_summary: the correct answer, every participant by order without its buzzer, and the ranking", async () => {
        const outcome = await triggerCorrectionWithTwoBuzzers(correctionOf({ results: [ALICE_RIGHT_ON_TOKEN_B, BOB_ON_A_BUZZER_GONE, CHARLIE_WITHOUT_BUZZER] }));

        expect(outcome.adminMessages).toEqual([{
            type: "question_result_summary",
            correct_answer: "A",
            results: [
                { participant_order: participantOrderOf(1), participant_name: "Alice", answer: "A", time_ms: 3100, correct: true, points_earned: 10, cumulative_score: 45 },
                { participant_order: participantOrderOf(2), participant_name: "Bob", answer: "C", time_ms: 5200, correct: false, points_earned: 0, cumulative_score: 25 },
                { participant_order: participantOrderOf(3), participant_name: "Charlie", answer: null, time_ms: 30000, correct: false, points_earned: 0, cumulative_score: 15 }
            ],
            ranking: RANKING
        }, GAME_STATE_SYNC]);
    });
    it("US-011/CA-25 and CA-26 tell a null correct answer as null, to the buzzers and to the admin", async () => {
        const outcome = await triggerCorrectionWithTwoBuzzers(correctionOf({ correct_answer: null, results: [ALICE_RIGHT_ON_TOKEN_B] }));

        expect(outcome.buzzerMessages[0]?.[0]).toMatchObject({ type: "question_result", correct_answer: null });
        expect(outcome.adminMessages[0]).toMatchObject({ type: "question_result_summary", correct_answer: null });
    });
    it("US-011/CA-28 sends an INVALID_STATE error to the admin alone, and reports no scores, when the pilot refuses the correction", async () => {
        const outcome = await triggerCorrectionWithTwoBuzzers({ kind: "invalid_state" });

        expectRefusedToTheAdminAlone(outcome);
        expect(mockWsEventReporter.scoresSaved).not.toHaveBeenCalled();
    });
    it("US-011/CA-29 sends an ANSWERS_PENDING error to the admin alone, and reports no scores, when the pilot says that answers are pending", async () => {
        const outcome = await triggerCorrectionWithTwoBuzzers({ kind: "answers_pending" });

        expectRefusedToTheAdminAlone(outcome, ANSWERS_PENDING_MESSAGE);
        expect(mockWsEventReporter.scoresSaved).not.toHaveBeenCalled();
    });
    it("US-009/CA-24 closes the socket of the admin with 1011 and reports an internal error, but no scores, when the pilot throws on trigger_correction", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        vi.mocked(gamePilot.correctQuestion).mockImplementation(() => { throw new Error("the scores cannot be saved"); });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const closing = new Promise<{ code: number, reason: string }>(resolve => admin.once('close', (code, reason) => resolve({ code, reason: reason.toString() })));

        admin.send(JSON.stringify({ type: "trigger_correction" }));

        await expect(closing).resolves.toEqual({ code: 1011, reason: "Internal server error." });
        expect(mockWsEventReporter.internalError).toHaveBeenCalledExactlyOnceWith("127.0.0.1");
        expect(mockWsEventReporter.scoresSaved).not.toHaveBeenCalled();
    });
    it("US-011/CA-23 and the chronometer section cancels the timer of the question when the pilot corrects it, so that no timer_end follows", async () => {
        const timerCancel = vi.fn();
        const { admin } = await revealChoicesThenCorrect(() => QUESTION_CORRECTED, timerCancel);

        expect(timerCancel).toHaveBeenCalledOnce();
        admin.close();
    });
    it.each<[string, ReturnType<GamePilot["correctQuestion"]>]>([
        ["refuses the correction as not allowed", { kind: "invalid_state" }],
        ["says that answers are pending", { kind: "answers_pending" }]
    ])("US-011/CA-23 keeps the timer of the question running when the pilot %s", async (_description, correction) => {
        const timerCancel = vi.fn();
        const { admin } = await revealChoicesThenCorrect(() => correction, timerCancel);

        expect(timerCancel).not.toHaveBeenCalled();
        admin.close();
    });
    it("US-011/CA-23 cancels the timer of the question when the correction comes from another admin connection than the one that revealed the choices", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        const timerCancel = vi.fn();
        vi.mocked(mockScheduler.schedule).mockImplementation((_callback, delayMs) => ({ cancel: delayMs === 20_000 ? timerCancel : () => { } }));
        vi.mocked(gamePilot.revealChoices).mockReturnValue({ kind: "revealed", question: QUESTION_CHOICES, open: OPEN_QUESTION });
        vi.mocked(gamePilot.correctQuestion).mockReturnValue(QUESTION_CORRECTED);
        const { client: firstAdmin } = await connectAuthenticated(port, "token-A");
        firstAdmin.send(JSON.stringify({ type: "trigger_choices" }));
        await vi.waitFor(() => expect(delaysScheduled()).toContain(20_000));
        const { client: secondAdmin } = await connectAuthenticated(port, "token-A");

        secondAdmin.send(JSON.stringify({ type: "trigger_correction" }));

        await vi.waitFor(() => expect(timerCancel).toHaveBeenCalledOnce());
        secondAdmin.close();
    });
    it("US-011/CA-30 sends nothing to the admin nor to any buzzer when the pilot moves the game to the next question", async () => {
        const { adminMessages, buzzerMessages } = await triggerNextQuestionWithTwoBuzzers({ kind: "moved" });

        expect(adminMessages).toEqual([GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[GAME_STATE_SYNC], [GAME_STATE_SYNC]]);
        expect(gamePilot.moveToNextQuestion).toHaveBeenCalledOnce();
    });
    it("US-011/CA-31, US-018/CA-8 sends game_completed with the final ranking to the admin and to every buzzer, then GAME_END to every buzzer, when the pilot completes the game", async () => {
        const { adminMessages, buzzerMessages } = await triggerNextQuestionWithTwoBuzzers({ kind: "completed", ranking: FINAL_RANKING });

        const gameCompleted = { type: "game_completed", ranking: FINAL_RANKING };
        expect(adminMessages).toEqual([gameCompleted, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[gameCompleted, playSound("GAME_END"), GAME_STATE_SYNC], [gameCompleted, playSound("GAME_END"), GAME_STATE_SYNC]]);
    });
    it("US-011/CA-32 sends an INVALID_STATE error to the admin alone when the pilot refuses the next question", async () => {
        const outcome = await triggerNextQuestionWithTwoBuzzers({ kind: "invalid_state" });

        expectRefusedToTheAdminAlone(outcome);
    });
    it("US-009/CA-24 closes the socket of the admin with 1011 and reports an internal error when the pilot throws on trigger_next_question", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        vi.mocked(gamePilot.moveToNextQuestion).mockRejectedValue(new Error("the game cannot be written"));
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const closing = new Promise<{ code: number, reason: string }>(resolve => admin.once('close', (code, reason) => resolve({ code, reason: reason.toString() })));

        admin.send(JSON.stringify({ type: "trigger_next_question" }));

        await expect(closing).resolves.toEqual({ code: 1011, reason: "Internal server error." });
        expect(mockWsEventReporter.internalError).toHaveBeenCalledExactlyOnceWith("127.0.0.1");
    });
    it("US-014/CA-1, CA-10, CA-11 and CA-12 sends the same intermediate_ranking to the admin and to every buzzer connected when the pilot ranks the game", async () => {
        const { adminMessages, buzzerMessages } = await triggerIntermediateRankingWithTwoBuzzers({ kind: "ranked", game_id: GAME_ID, game_status: "QUESTION_CLOSED", ranking: INTERMEDIATE_RANKING });

        const intermediateRanking = { type: "intermediate_ranking", ranking: INTERMEDIATE_RANKING };
        expect(adminMessages).toEqual([intermediateRanking, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[intermediateRanking, GAME_STATE_SYNC], [intermediateRanking, GAME_STATE_SYNC]]);
    });
    it("US-014/CA-16 reports the request with the game, its status and the size of the ranking when the pilot ranks the game", async () => {
        await triggerIntermediateRankingWithTwoBuzzers({ kind: "ranked", game_id: GAME_ID, game_status: "OPEN", ranking: INTERMEDIATE_RANKING });

        expect(mockWsEventReporter.intermediateRankingRequested).toHaveBeenCalledExactlyOnceWith({ game_id: GAME_ID, game_status: "OPEN", ranking_size: 2 });
    });
    it("US-014/CA-2 and CA-4 sends an INVALID_STATE error to the admin alone, and reports no request, when the pilot refuses the ranking", async () => {
        const outcome = await triggerIntermediateRankingWithTwoBuzzers({ kind: "invalid_state" });

        expectRefusedToTheAdminAlone(outcome);
        expect(mockWsEventReporter.intermediateRankingRequested).not.toHaveBeenCalled();
    });
    it("US-009/CA-24 closes the socket of the admin with 1011 and reports an internal error when the pilot rejects on trigger_intermediate_ranking", async () => {
        vi.mocked(gamePilot.intermediateRanking).mockRejectedValue(new Error("the username cannot be read"));

        await expectAdminClosedOnInternalError("trigger_intermediate_ranking");
    });
    it.each([
        ["CA-41", "image", IMAGE_PATH],
        ["CA-42", "sound", AUDIO_PATH]
    ] as const)("US-016/%s sends the same question_media with the %s and the URL of its file to the admin and to every buzzer connected when the pilot finds it", async (_ca, media, path) => {
        const { adminMessages, buzzerMessages } = await triggerMediaWithTwoBuzzers(media, { kind: "found", question_index: 4, path });

        const questionMedia = { type: "question_media", question_index: 4, media, url: MEDIA_BASE_URL + path };
        expect(adminMessages).toEqual([questionMedia, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[questionMedia, GAME_STATE_SYNC], [questionMedia, GAME_STATE_SYNC]]);
        expect(gamePilot.announceMedia).toHaveBeenCalledExactlyOnceWith(media);
    });
    it("US-016/CA-51 writes the address of the hub as it is at each trigger_media, not as it was at the first one, when the box changes it while the hub runs", async () => {
        await triggerMediaWithTwoBuzzers("image", { kind: "found", question_index: 4, path: IMAGE_PATH });
        mediaBaseUrlNow = MOVED_MEDIA_BASE_URL;

        const { buzzerMessages } = await triggerMediaWithTwoBuzzers("image", { kind: "found", question_index: 4, path: IMAGE_PATH });

        const questionMedia = { type: "question_media", question_index: 4, media: "image", url: MOVED_MEDIA_BASE_URL + IMAGE_PATH };
        expect(buzzerMessages).toEqual([[questionMedia, GAME_STATE_SYNC], [questionMedia, GAME_STATE_SYNC]]);
    });
    it("US-017/CA-37 writes the address of the hub as it is at each play_sound, when the box changes it while the hub runs", async () => {
        jinglePaths.pathOf.mockReturnValue(JINGLE_PATH);
        await sendWithTwoBuzzers("admin", { type: "play_sound", sound_id: JINGLE_ID });
        mediaBaseUrlNow = MOVED_MEDIA_BASE_URL;

        const { buzzerMessages } = await sendWithTwoBuzzers("admin", { type: "play_sound", sound_id: JINGLE_ID });

        const jingle = { type: "play_sound_url", sound_id: JINGLE_ID, url: MOVED_MEDIA_BASE_URL + JINGLE_PATH };
        expect(buzzerMessages).toEqual([[jingle, GAME_STATE_SYNC], [jingle, GAME_STATE_SYNC]]);
    });
    it("US-016/CA-52 reports the media sent with the index of the question, the media and the two buzzers reached", async () => {
        await triggerMediaWithTwoBuzzers("sound", { kind: "found", question_index: 4, path: AUDIO_PATH });

        expect(mockWsEventReporter.questionMediaSent).toHaveBeenCalledExactlyOnceWith({ question_index: 4, media: "sound", targets_reached: 2 });
    });
    it("US-016/CA-52 sends question_media to the admin, and reports no buzzer reached, when no buzzer is connected", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        vi.mocked(gamePilot.announceMedia).mockReturnValue({ kind: "found", question_index: 0, path: IMAGE_PATH });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const reception = receiveUntil(admin, "game_state_sync");

        admin.send(JSON.stringify({ type: "trigger_media", media: "image" }));
        admin.send(JSON.stringify({ type: "request_game_state" }));

        expect(await reception).toEqual([{ type: "question_media", question_index: 0, media: "image", url: MEDIA_BASE_URL + IMAGE_PATH }, GAME_STATE_SYNC]);
        expect(mockWsEventReporter.questionMediaSent).toHaveBeenCalledExactlyOnceWith({ question_index: 0, media: "image", targets_reached: 0 });
        admin.close();
    });
    it.each([
        ["is absent", {}],
        ["is null", { media: null }],
        ["is a number", { media: 1 }],
        ["is an array", { media: ["image"] }],
        ["is empty", { media: "" }],
        ["is audio, the name of the upload", { media: "audio" }],
        ["is video", { media: "video" }],
        ["is in capitals", { media: "IMAGE" }]
    ])("US-016/CA-46 and CA-48 sends an INVALID_MESSAGE error to the admin alone, and asks the pilot nothing, when media %s", async (_case, fields) => {
        vi.mocked(gamePilot.announceMedia).mockReturnValue({ kind: "invalid_state" });

        const outcome = await sendWithTwoBuzzers("admin", { type: "trigger_media", ...fields });

        expectRefusedToTheAdminAlone(outcome, { type: "error", code: "INVALID_MESSAGE", message: "Missing or invalid field: media." });
        expect(gamePilot.announceMedia).not.toHaveBeenCalled();
        expect(mockWsEventReporter.questionMediaSent).not.toHaveBeenCalled();
    });
    it.each([
        ["CA-44", { kind: "invalid_state" }, INVALID_STATE_MESSAGE],
        ["CA-45", { kind: "no_more_questions" }, NO_MORE_QUESTIONS_MESSAGE],
        ["CA-47", { kind: "media_not_found" }, { type: "error", code: "MEDIA_NOT_FOUND", message: "The question has no media of this type." }]
    ] as const)("US-016/%s sends the error to the admin alone, and reports nothing, when the pilot answers %o", async (_ca, lookup, error) => {
        const outcome = await triggerMediaWithTwoBuzzers("image", lookup);

        expectRefusedToTheAdminAlone(outcome, error);
        expect(mockWsEventReporter.questionMediaSent).not.toHaveBeenCalled();
    });
    it.each<[string, object, () => void]>([
        ["US-011/CA-6, INVALID_STATE", { type: "trigger_title" }, () => { vi.mocked(gamePilot.announceTitle).mockReturnValue({ kind: "invalid_state" }); }],
        ["US-011/CA-8, NO_MORE_QUESTIONS", { type: "trigger_title" }, () => { vi.mocked(gamePilot.announceTitle).mockReturnValue({ kind: "no_more_questions" }); }],
        ["US-011/CA-13, INVALID_STATE", { type: "trigger_choices" }, () => { vi.mocked(gamePilot.revealChoices).mockReturnValue({ kind: "invalid_state" }); }],
        ["US-011/CA-28, INVALID_STATE", { type: "trigger_correction" }, () => { vi.mocked(gamePilot.correctQuestion).mockReturnValue({ kind: "invalid_state" }); }],
        ["US-011/CA-29, ANSWERS_PENDING", { type: "trigger_correction" }, () => { vi.mocked(gamePilot.correctQuestion).mockReturnValue({ kind: "answers_pending" }); }],
        ["US-011/CA-32, INVALID_STATE", { type: "trigger_next_question" }, () => { vi.mocked(gamePilot.moveToNextQuestion).mockResolvedValue({ kind: "invalid_state" }); }],
        ["US-012/CA-21, INVALID_STATE", { type: "validate_answer" }, () => { vi.mocked(gamePilot.validateAnswer).mockReturnValue({ kind: "invalid_state" }); }],
        ["US-012/CA-26, INVALID_STATE", { type: "invalidate_answer" }, () => { vi.mocked(gamePilot.invalidateAnswer).mockReturnValue({ kind: "invalid_state" }); }],
        ["US-014/CA-2, INVALID_STATE", { type: "trigger_intermediate_ranking" }, () => { vi.mocked(gamePilot.intermediateRanking).mockResolvedValue({ kind: "invalid_state" }); }],
        ["US-016/CA-44, INVALID_STATE", { type: "trigger_media", media: "image" }, () => { vi.mocked(gamePilot.announceMedia).mockReturnValue({ kind: "invalid_state" }); }],
        ["US-016/CA-45, NO_MORE_QUESTIONS", { type: "trigger_media", media: "image" }, () => { vi.mocked(gamePilot.announceMedia).mockReturnValue({ kind: "no_more_questions" }); }],
        ["US-016/CA-46, INVALID_MESSAGE", { type: "trigger_media" }, () => { }],
        ["US-016/CA-47, MEDIA_NOT_FOUND", { type: "trigger_media", media: "image" }, () => { vi.mocked(gamePilot.announceMedia).mockReturnValue({ kind: "media_not_found" }); }],
        ["US-017/CA-25, SOUND_NOT_FOUND", { type: "play_sound", sound_id: JINGLE_ID }, () => { jinglePaths.pathOf.mockReturnValue(undefined); }],
        ["US-017/CA-28, INVALID_MESSAGE on targets", { type: "play_sound", sound_id: JINGLE_ID, targets: 42 }, () => { }],
        ["US-017/CA-28, INVALID_MESSAGE on a sound_id that is not a UUID", { type: "play_sound", sound_id: "not-a-uuid" }, () => { }],
        ["US-018/CA-12, INVALID_MESSAGE on sound_id", { type: "trigger_system_sound" }, () => { }],
        ["US-018/CA-13, UNKNOWN_SYSTEM_SOUND", { type: "trigger_system_sound", sound_id: "NOT_A_SOUND" }, () => { }]
    ])("decision #310, %s keeps the admin connected, and reports the error it could not send, when the socket of the admin throws as %o is refused", async (_criteria, message, refuse) => {
        refuse();

        const { adminMessages, buzzerMessages } = await sendWithTwoBuzzers("admin", message, ["token-A"], "error");

        expect(adminMessages).toEqual([GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[GAME_STATE_SYNC], [GAME_STATE_SYNC]]);
        expect(mockWsEventReporter.broadcastSendFailed).toHaveBeenCalledExactlyOnceWith({ message_type: "error", username: "user of token-A", error: "socket broken" });
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it("US-012/CA-27 reports the scores saved, the winner's row alone, when the pilot validates the answer", async () => {
        await validateWithTwoBuzzers({ kind: "validated", question: SPEED_WON_BY_CHARLIE });

        expect(gamePilot.validateAnswer).toHaveBeenCalledOnce();
        expect(mockWsEventReporter.scoresSaved).toHaveBeenCalledExactlyOnceWith({ game_id: GAME_ID, question_index: 2, participants_count: 1 });
    });
    it("US-012/CA-31 sends each buzzer connected of a participant its own question_result, with the correct answer as text and no player answer, and nothing to a buzzer gone or to a participant with none", async () => {
        const { buzzerMessages } = await validateWithTwoBuzzers({ kind: "validated", question: SPEED_WON_BY_CHARLIE });

        expect(buzzerMessages).toEqual([
            [{ type: "question_result", correct_answer: "Pacifique", correct: false, points_earned: 0, cumulative_score: 45 }, playSound("WRONG_ANSWER"), GAME_STATE_SYNC],
            [{ type: "question_result", correct_answer: "Pacifique", correct: true, points_earned: 20, cumulative_score: 55 }, playSound("CORRECT_ANSWER"), GAME_STATE_SYNC]
        ]);
    });
    it("US-012/CA-32 sends the admin alone the question_result_summary: the winner without its status, the buzzers in the order of the buzzes and the ranking, without the correct answer", async () => {
        const { adminMessages } = await validateWithTwoBuzzers({ kind: "validated", question: SPEED_WON_BY_CHARLIE });

        expect(adminMessages).toEqual([{
            type: "question_result_summary",
            winner: { participant_order: participantOrderOf(3), participant_name: "Charlie", time_ms: 4100, points_earned: 20, cumulative_score: 55 },
            buzzers: [
                { participant_order: participantOrderOf(1), participant_name: "Alice", status: "invalidated", time_ms: 15000, points_earned: 0, cumulative_score: 45 },
                { participant_order: participantOrderOf(3), participant_name: "Charlie", status: "winner", time_ms: 4100, points_earned: 20, cumulative_score: 55 }
            ],
            ranking: SPEED_WON_BY_CHARLIE.ranking
        }, GAME_STATE_SYNC]);
    });
    it("US-012/CA-21 sends an INVALID_STATE error to the admin alone, and reports no scores, when the pilot refuses the validation", async () => {
        const outcome = await validateWithTwoBuzzers({ kind: "invalid_state" });

        expectRefusedToTheAdminAlone(outcome);
        expect(mockWsEventReporter.scoresSaved).not.toHaveBeenCalled();
    });
    it("US-009/CA-24 closes the socket of the admin with 1011 and reports an internal error, but no scores, when the pilot throws on validate_answer", async () => {
        vi.mocked(gamePilot.validateAnswer).mockImplementation(() => { throw new Error("the scores cannot be saved"); });

        await expectAdminClosedOnInternalError("validate_answer");

        expect(mockWsEventReporter.scoresSaved).not.toHaveBeenCalled();
    });
    it.each([
        ["a buzzer", "token-B"],
        ["the admin", "token-A"]
    ])("US-015/CA-1 schedules the first ping 30 seconds after auth_success for %s", async (_who, token) => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });

        const { client } = await connectAuthenticated(port, token);

        expect(heartbeatsScheduled()).toBe(1);
        client.close();
    });
    it("US-015/CA-4 to CA-10 pings a buzzer that never answers three times, then closes it, takes it off the registry, tells the admin and reports the timeout then the disconnection, and asks the pilot again whether everyone answered", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const adminMessages = collectTypes(admin);
        const { client: buzzer } = await connectAuthenticated(port, "token-B", { autoPong: false });
        let pings = 0;
        buzzer.on("ping", () => { pings++; });
        const closing = new Promise<void>(resolve => buzzer.once("close", () => resolve()));
        const answeredBefore = vi.mocked(gamePilot.announceAllAnswered).mock.calls.length;

        [1, 2, 3].forEach(() => tickLastHeartbeat());
        await vi.waitFor(() => expect(pings).toBe(3));
        expect(registry.buzzer(buzzerSubOf("token-B"))).toBeDefined();
        expect(mockWsEventReporter.heartbeatTimeout).not.toHaveBeenCalled();
        tickLastHeartbeat();
        await closing;

        expect(mockWsEventReporter.heartbeatTimeout).toHaveBeenCalledExactlyOnceWith({ username: "user of token-B", role: "buzzer", ip: "127.0.0.1", missedPings: 3 });
        expect(registry.buzzer(buzzerSubOf("token-B"))).toBeUndefined();
        await vi.waitFor(() => expect(adminMessages).toContain("buzzer_disconnected"));
        expect(mockWsEventReporter.disconnected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ username: expect.any(String) as unknown, role: expect.any(String) as unknown, ip: expect.any(String) as unknown, closeCode: expect.any(Number) as unknown, buzzersConnected: 0, adminConnected: true, buzzersMax: maxConnections }));
        expect(vi.mocked(gamePilot.announceAllAnswered).mock.calls.length).toBe(answeredBefore + 1);
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
        admin.close();
    });
    it("US-015/CA-2 and US-021/CA-1 starts no heartbeat and no token warning for a connection that has not authenticated", async () => {
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        await new Promise<void>(resolve => client.once("open", () => resolve()));
        await vi.waitFor(() => expect(mockWsEventReporter.connected).toHaveBeenCalledOnce());

        expect(allDelaysScheduled()).toEqual([AUTH_TIMEOUT_MS]);
        client.close();
    });
    it.each([
        ["an invalid token", () => { acceptAnyToken({}); mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: false, reason: "invalid" }); }, 4001, 0],
        ["an expired token", () => { acceptAnyToken({}); mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: false, reason: "expired" }); }, 4002, 0],
        ["a subject that no participant has", () => { acceptAnyToken({}); mockParticipantResolver.resolve = vi.fn().mockResolvedValue(null); }, 4001, 0],
        ["a server that is full, for the buzzer refused only", () => { acceptAnyToken({ "token-B": UserRole.PLAYER, "token-D": UserRole.PLAYER }); mockWsRouteConfiguration.maxConnections = 1; }, 4005, 1]
    ])("US-015/CA-2 and US-021/CA-1 and CA-5 starts no heartbeat, no token warning and no token expiry for a connection that is refused for %s", async (_cause, arrange, code, heartbeatsOfOthers) => {
        arrange();
        const others = heartbeatsOfOthers === 0 ? [] : [(await connectAuthenticated(port, "token-B")).client];

        const refused = await connectRefused(port, "token-D");

        expect(refused.code).toBe(code);
        expect(heartbeatsScheduled()).toBe(heartbeatsOfOthers);
        expect(tokenWarningsScheduled()).toBe(heartbeatsOfOthers);
        expect(tokenExpiryCallbacks()).toHaveLength(heartbeatsOfOthers);
        closeAll(...others);
    });
    // The timers of a connection that end with it: the heartbeat (US-015), the token warning and the token expiry (US-021), cycles that start and stop together and know nothing of each other.
    const CONNECTION_TIMERS = [
        ["US-015/CA-3 and CA-11", "heartbeat", HEARTBEAT_INTERVAL_MS],
        ["US-021/CA-4 and CA-19", "token warning", TOKEN_WARNING_DELAY_MS],
        ["US-021/CA-9 and CA-19", "token expiry", TOKEN_EXPIRY_DELAY_MS]
    ] as const;
    // Each timer of a connection, for each way a newer connection replaces it.
    const TIMERS_OF_A_REPLACED_SOCKET = CONNECTION_TIMERS.flatMap(([criteria, timer, delayMs]) => [
        [criteria, timer, "a second buzzer of the same subject replaces a buzzer", "token-B", UserRole.PLAYER, delayMs] as const,
        [criteria, timer, "a second admin replaces the admin", "token-A", UserRole.ADMIN, delayMs] as const
    ]);
    it.each(CONNECTION_TIMERS)("%s cancels the %s of a connection that its client closes", async (_criteria, _timer, delayMs) => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        const cancels = spyOnCancels(delayMs);
        const { client } = await connectAuthenticated(port, "token-B");
        expect(cancels[0]).not.toHaveBeenCalled();

        client.close();

        await vi.waitFor(() => expect(cancels[0]).toHaveBeenCalledOnce());
        expect(cancels).toHaveLength(1);
    });
    it.each(TIMERS_OF_A_REPLACED_SOCKET)("%s cancels the %s of the socket that is replaced in 4004 when %s, and keeps the one of the newcomer", async (_criteria, _timer, _replacement, token, role, delayMs) => {
        acceptAnyToken({ [token]: role });
        const cancels = spyOnCancels(delayMs);
        const { client: first } = await connectAuthenticated(port, token);
        const replaced = new Promise<number>(resolve => first.once("close", code => resolve(code)));

        const { client: second } = await connectAuthenticated(port, token);

        await expect(replaced).resolves.toBe(4004);
        await vi.waitFor(() => expect(cancels[0]).toHaveBeenCalledOnce());
        expect(cancels[1]).not.toHaveBeenCalled();
        second.close();
    });
    it.each(TIMERS_OF_A_REPLACED_SOCKET)("%s cancels the %s of the socket that is replaced in 4004 without waiting for its client to answer the closing, when %s", async (_criteria, _timer, _replacement, token, role, delayMs) => {
        acceptAnyToken({ [token]: role });
        const cancels = spyOnCancels(delayMs);
        const { client: dead } = await connectAuthenticated(port, token);
        dead.pause();

        const { client: second } = await connectAuthenticated(port, token);

        try {
            await vi.waitFor(() => expect(cancels[0]).toHaveBeenCalledOnce());
            expect(cancels[1]).not.toHaveBeenCalled();
        } finally {
            dead.terminate();
            second.close();
        }
    });
    it("US-015/CA-3 cancels the timer of the tick to come when the heartbeat itself closes the connection, and no timer that already ran", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        const cancels = spyOnCancels(HEARTBEAT_INTERVAL_MS);
        const { client } = await connectAuthenticated(port, "token-B", { autoPong: false });

        await closeByHeartbeat(client);

        await vi.waitFor(() => expect(registry.buzzer(buzzerSubOf("token-B"))).toBeUndefined());
        expect(cancels).toHaveLength(4);
        expect(cancels[3]).toHaveBeenCalledOnce();
        expect(cancels.slice(0, 3).some(cancel => cancel.mock.calls.length > 0)).toBe(false);
    });
    it("US-015/CA-12 reports an internal error, closes the connection in 1011, takes it off the registry and cancels its heartbeat when the report of the timeout throws, with the other connections left alone", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        const cancels = spyOnCancels(HEARTBEAT_INTERVAL_MS);
        vi.mocked(mockWsEventReporter.heartbeatTimeout).mockImplementation(() => { throw new Error("logger broken"); });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const { client: buzzer } = await connectAuthenticated(port, "token-B", { autoPong: false });
        const closing = new Promise<{ code: number, reason: string }>(resolve => buzzer.once("close", (code, reason) => resolve({ code, reason: reason.toString() })));

        [1, 2, 3, 4].forEach(() => tickLastHeartbeat());

        await expect(closing).resolves.toEqual({ code: 1011, reason: "Internal server error." });
        expect(mockWsEventReporter.internalError).toHaveBeenCalledExactlyOnceWith("127.0.0.1");
        await vi.waitFor(() => expect(registry.buzzer(buzzerSubOf("token-B"))).toBeUndefined());
        expect(cancels).toHaveLength(5);
        expect(cancels[4]).toHaveBeenCalledOnce();
        expect(cancels.filter(cancel => cancel.mock.calls.length > 0)).toHaveLength(1);
        expect(registry.admin()).toBeDefined();
        admin.close();
    });
    it("US-021/CA-1 sends token_expiring_soon to a buzzer right after auth_success, without a timer, when its token has 300 seconds left, and to nobody else", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const adminMessages = collectTypes(admin);
        mockExpirationExtractor.extract = vi.fn().mockReturnValue(FROZEN_NOW_SECONDS + 300);
        const { client: buzzer, messages } = authenticateLogging(port, "token-B");

        await vi.waitFor(() => expect(messages.map(message => message.type)).toEqual(["auth_success", "token_expiring_soon"]));
        expect(messages[1]).toEqual({ type: "token_expiring_soon", expires_in: 300 });
        expect(delaysScheduled()).toEqual([AUTH_TIMEOUT_MS, AUTH_TIMEOUT_MS]);
        await vi.waitFor(() => expect(adminMessages).toContain("buzzer_connected"));
        expect(adminMessages).not.toContain("token_expiring_soon");
        closeAll(admin, buzzer);
    });
    it("US-021/CA-1 and CA-5 announces to an admin whose token is already expired its game_state_sync before token_expiring_soon and token_expired, and closes in 4002 last", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        vi.mocked(gamePilot.adminGameState).mockResolvedValue({ game_id: gameIdOf("g1"), status: "IN_ERROR" as const, question_index: 1, quiz_id: quizIdOf("q1"), participants: [] });
        mockExpirationExtractor.extract = vi.fn().mockReturnValue(FROZEN_NOW_SECONDS - 1);
        const { client, messages } = authenticateLogging(port, "token-A");
        const closing = closeOf(client);

        await expect(closing).resolves.toEqual({ code: 4002, reason: "Token expired." });
        expect(messages.map(message => message.type)).toEqual(["auth_success", "game_state_sync", "token_expiring_soon", "token_expired"]);
    });
    it("US-021/CA-1 announces to an admin whose token has 300 seconds left its game_state_sync before token_expiring_soon, and keeps the connection open", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        vi.mocked(gamePilot.adminGameState).mockResolvedValue({ game_id: gameIdOf("g1"), status: "IN_ERROR" as const, question_index: 1, quiz_id: quizIdOf("q1"), participants: [] });
        mockExpirationExtractor.extract = vi.fn().mockReturnValue(FROZEN_NOW_SECONDS + 300);
        const { client, messages } = authenticateLogging(port, "token-A");

        await vi.waitFor(() => expect(messages.map(message => message.type)).toEqual(["auth_success", "game_state_sync", "token_expiring_soon"]));
        expect(client.readyState).toBe(WebSocket.OPEN);
        client.close();
    });
    it("US-021/CA-1 and CA-5 announces to a buzzer whose token is already expired its game_resumed and its replay before token_expiring_soon and token_expired, and closes in 4002 last", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.resumptionOf).mockReturnValue({ game_id: gameIdOf("g1"), resumption: { question_index: 4, cumulative_score: 0, status: "QUESTION_OPEN", participant_name: "Alice" } });
        vi.mocked(gamePilot.replayOf).mockReturnValue([{ type: "answer_received" }, { type: "question_title", ...QUESTION_TITLE }]);
        mockExpirationExtractor.extract = vi.fn().mockReturnValue(FROZEN_NOW_SECONDS - 1);
        const { client, messages } = authenticateLogging(port, "token-B");
        const closing = closeOf(client);

        await expect(closing).resolves.toEqual({ code: 4002, reason: "Token expired." });
        expect(messages.map(message => message.type)).toEqual(["auth_success", "game_resumed", "answer_received", "question_title", "token_expiring_soon", "token_expired"]);
    });
    it("US-021/CA-1 and CA-5 tells the admin that a buzzer whose token is already expired is connected, and journals its authentication, before the warning and the expiry of its token", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const adminMessages = collectTypes(admin);
        mockExpirationExtractor.extract = vi.fn().mockReturnValue(FROZEN_NOW_SECONDS - 1);
        vi.mocked(mockWsEventReporter.authenticated).mockClear();
        const { client: buzzer } = authenticateLogging(port, "token-B");
        const closing = closeOf(buzzer);

        await expect(closing).resolves.toEqual({ code: 4002, reason: "Token expired." });
        await vi.waitFor(() => expect(adminMessages).toContain("buzzer_disconnected"));
        expect(adminMessages.filter(type => type.startsWith("buzzer_"))).toEqual(["buzzer_connected", "buzzer_disconnected"]);
        const journalled = vi.mocked(mockWsEventReporter.authenticated).mock.invocationCallOrder[0] as number;
        expect(journalled).toBeLessThan(vi.mocked(mockWsEventReporter.tokenExpiringSoon).mock.invocationCallOrder[0] as number);
        expect(journalled).toBeLessThan(vi.mocked(mockWsEventReporter.connectionExpired).mock.invocationCallOrder[0] as number);
        admin.close();
    });
    it("US-021/CA-1, CA-2 and CA-5 schedules the warning of a token 300 seconds before it expires and, apart, its expiry at exp - now, and sends token_expiring_soon to the buzzer when the warning expires", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        const { client, messages } = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(messages.map(message => message.type)).toEqual(["auth_success"]));
        expect(allDelaysScheduled()).toEqual([AUTH_TIMEOUT_MS, HEARTBEAT_INTERVAL_MS, TOKEN_WARNING_DELAY_MS, TOKEN_EXPIRY_DELAY_MS]);

        mockClock.now = () => new Date((FROZEN_NOW_SECONDS + TOKEN_LIFETIME_SECONDS - 300) * 1000);
        tokenWarningCallbacks().at(-1)?.();

        await vi.waitFor(() => expect(messages.map(message => message.type)).toEqual(["auth_success", "token_expiring_soon"]));
        expect(messages[1]).toEqual({ type: "token_expiring_soon", expires_in: 300 });
        client.close();
    });
    it("US-021/CA-19 cancels the token warning of a connection that the heartbeat closes", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        const cancels = spyOnCancels(TOKEN_WARNING_DELAY_MS);
        const { client } = await connectAuthenticated(port, "token-B", { autoPong: false });

        await closeByHeartbeat(client);

        await vi.waitFor(() => expect(cancels[0]).toHaveBeenCalledOnce());
        expect(cancels).toHaveLength(1);
    });
    it("US-021/CA-3 sends token_expiring_soon to the connection whose timer expired, and to no other connection", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER, "token-C": UserRole.PLAYER });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const adminMessages = collectTypes(admin);
        const { client: first, messages: firstMessages } = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(firstMessages).toHaveLength(1));
        const { client: second, messages: secondMessages } = authenticateLogging(port, "token-C");
        await vi.waitFor(() => expect(secondMessages).toHaveLength(1));

        mockClock.now = () => new Date((FROZEN_NOW_SECONDS + TOKEN_LIFETIME_SECONDS - 300) * 1000);
        tokenWarningCallbacks()[2]?.();

        await vi.waitFor(() => expect(secondMessages.map(message => message.type)).toEqual(["auth_success", "token_expiring_soon"]));
        // The hub reads the frames of a socket in order: the answer to this request tells that nothing was sent to the others before it.
        await Promise.all([admin, first].map(client => requestGameState(client)));
        expect(firstMessages.map(message => message.type)).not.toContain("token_expiring_soon");
        expect(adminMessages).not.toContain("token_expiring_soon");
        closeAll(admin, first, second);
    });
    it("US-021/CA-1 reports the warning that it sent with the username and the role of the connection, 300 seconds left", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        mockExpirationExtractor.extract = vi.fn().mockReturnValue(FROZEN_NOW_SECONDS + 10);
        const { client, messages } = authenticateLogging(port, "token-B");

        await vi.waitFor(() => expect(messages).toHaveLength(2));

        expect(mockWsEventReporter.tokenExpiringSoon).toHaveBeenCalledExactlyOnceWith({ username: "user of token-B", role: "buzzer", expiresIn: 300 });
        client.close();
    });
    it("US-021/CA-6 to CA-8 sends token_expired to a buzzer whose token expires, closes it in 4002, frees its slot, tells the admin and reports it, and the admin stays", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const adminMessages = collectTypes(admin);
        const { client: buzzer, messages } = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(adminMessages).toContain("buzzer_connected"));
        const closing = closeOf(buzzer);

        expect(tokenExpiryCallbacks()).toHaveLength(2);
        mockClock.now = () => new Date((FROZEN_NOW_SECONDS + TOKEN_LIFETIME_SECONDS) * 1000);
        tokenExpiryCallbacks()[1]?.();

        await expect(closing).resolves.toEqual({ code: 4002, reason: "Token expired." });
        expect(messages.map(message => message.type)).toEqual(["auth_success", "token_expired"]);
        expect(messages[1]).toEqual({ type: "token_expired" });
        await vi.waitFor(() => expect(registry.buzzer(buzzerSubOf("token-B"))).toBeUndefined());
        await vi.waitFor(() => expect(adminMessages).toContain("buzzer_disconnected"));
        expect(mockWsEventReporter.connectionExpired).toHaveBeenCalledExactlyOnceWith({ username: "user of token-B", role: "buzzer" });
        expect(registry.admin()).toBeDefined();
        admin.close();
    });
    it("US-021/CA-8 frees at once the slot of a buzzer whose token expired: a new buzzer is admitted on a server that was full", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER, "token-C": UserRole.PLAYER });
        mockWsRouteConfiguration.maxConnections = 1;
        const { client: expired } = await connectAuthenticated(port, "token-B");
        const closing = closeOf(expired);
        expect(tokenExpiryCallbacks()).toHaveLength(1);
        mockClock.now = () => new Date((FROZEN_NOW_SECONDS + TOKEN_LIFETIME_SECONDS) * 1000);
        tokenExpiryCallbacks()[0]?.();
        await expect(closing).resolves.toEqual({ code: 4002, reason: "Token expired." });
        await vi.waitFor(() => expect(registry.buzzer(buzzerSubOf("token-B"))).toBeUndefined());

        const { client: newcomer, answer } = await connectAuthenticated(port, "token-C");

        expect(answer).toEqual(expect.objectContaining({ type: "auth_success", username: "user of token-C" }));
        newcomer.close();
    });
    it("US-021/CA-8 frees at once the slot of an admin whose token expired: the registry has no admin left and reports it", async () => {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const closing = closeOf(admin);
        mockClock.now = () => new Date((FROZEN_NOW_SECONDS + TOKEN_LIFETIME_SECONDS) * 1000);

        tokenExpiryCallbacks()[0]?.();

        await expect(closing).resolves.toEqual({ code: 4002, reason: "Token expired." });
        await vi.waitFor(() => expect(mockWsEventReporter.disconnected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ username: expect.any(String) as unknown, role: expect.any(String) as unknown, ip: expect.any(String) as unknown, closeCode: expect.any(Number) as unknown, buzzersConnected: 0, adminConnected: false, buzzersMax: mockWsRouteConfiguration.maxConnections })));
        expect(registry.admin()).toBeUndefined();
    });
    it("US-021 (race between token_expired and auth_refresh) ignores an auth_refresh that arrives once the expiry of the token closed the connection: no auth_success, no report, no timer started again", async () => {
        const { client, messages, closing } = await authenticateRenewable();
        mockClock.now = () => new Date((FROZEN_NOW_SECONDS + TOKEN_LIFETIME_SECONDS) * 1000);

        // The client sends its renewal before it receives the closing frame: the hub reads it on a connection it is closing.
        tokenExpiryCallbacks()[0]?.();
        client.send(JSON.stringify({ type: "auth_refresh", token: "token-B+renewed" }));

        await expect(closing).resolves.toEqual({ code: 4002, reason: "Token expired." });
        expect(messages.map(message => message.type)).toEqual(["auth_success", "token_expired"]);
        expect(mockWsEventReporter.tokenRefreshed).not.toHaveBeenCalled();
        expect(allDelaysScheduled()).not.toContain(RENEWED_WARNING_DELAY_MS);
        expect(allDelaysScheduled()).not.toContain(RENEWED_LIFETIME_SECONDS * 1000);
    });
    const REPLACEMENTS = [
        ["a second buzzer of the same subject replaces a buzzer", "token-B", UserRole.PLAYER],
        ["a second admin replaces the admin", "token-A", UserRole.ADMIN]
    ] as const;
    it.each(REPLACEMENTS)("US-021/CA-23 (race between a replacement in 4004 and auth_refresh) ignores an auth_refresh read on the socket replaced, when %s: no auth_success, no report, no timer started again, the timers of the newcomer kept", async (_replacement, token, role) => {
        acceptRenewableTokens({ [token]: role });
        const cancels = spyOnCancels(TOKEN_EXPIRY_DELAY_MS);
        const { client: replaced } = await connectAuthenticated(port, token);
        replaced.pause();
        const { client: newcomer } = await connectAuthenticated(port, token);

        try {
            // The replaced client never reads the closing: its renewal reaches a socket the hub is closing. The message sent after it, handled in order, proves the renewal was read.
            replaced.send(JSON.stringify({ type: "auth_refresh", token: `${token}+renewed` }));
            replaced.send("not json");
            await vi.waitFor(() => expect(mockWsEventReporter.messageIgnored).toHaveBeenCalledOnce());

            expect(mockWsEventReporter.tokenRefreshed).not.toHaveBeenCalled();
            expect(allDelaysScheduled()).not.toContain(RENEWED_WARNING_DELAY_MS);
            expect(allDelaysScheduled()).not.toContain(RENEWED_LIFETIME_SECONDS * 1000);
            expect(cancels).toHaveLength(2);
            expect(cancels[0]).toHaveBeenCalledOnce();
            expect(cancels[1]).not.toHaveBeenCalled();
        } finally {
            replaced.terminate();
            newcomer.close();
        }
    });
    it.each(REPLACEMENTS)("US-021/CA-24 renews the token of a connection until the newcomer is registered, then closes it in 4004 and cancels its renewed timers, when %s", async (_replacement, token, role) => {
        acceptRenewableTokens({ [token]: role });
        const renewedCancels = spyOnCancels(RENEWED_WARNING_DELAY_MS);
        const { client: first, messages: firstMessages } = authenticateLogging(port, token);
        await vi.waitFor(() => expect(firstMessages).toHaveLength(1));
        const replaced = closeOf(first);
        const resolution = deferred<{ username: string, role: UserRole }>();
        mockParticipantResolver.resolve = vi.fn().mockReturnValue(resolution.promise);
        const { client: second, messages: secondMessages } = authenticateLogging(port, token);
        await vi.waitFor(() => expect(mockParticipantResolver.resolve).toHaveBeenCalled());

        try {
            first.send(JSON.stringify({ type: "auth_refresh", token: `${token}+renewed` }));
            await vi.waitFor(() => expect(firstMessages).toHaveLength(2));
            expect(firstMessages[1]).toEqual({ type: "auth_success", username: `user of ${token}`, role: role === UserRole.ADMIN ? "admin" : "buzzer", expires_in: RENEWED_LIFETIME_SECONDS });
            expect(mockWsEventReporter.tokenRefreshed).toHaveBeenCalledOnce();

            resolution.resolve({ username: `user of ${token}`, role });

            await expect(replaced).resolves.toEqual({ code: 4004, reason: "Session replaced." });
            await vi.waitFor(() => expect(secondMessages.length).toBeGreaterThanOrEqual(1));
            expect(secondMessages[0]).toEqual(expect.objectContaining({ type: "auth_success", expires_in: TOKEN_LIFETIME_SECONDS }));
            expect(renewedCancels).toHaveLength(1);
            expect(renewedCancels[0]).toHaveBeenCalledOnce();
        } finally {
            second.close();
        }
    });
    it("US-021/CA-10 and CA-11 answers a buzzer that sends auth_refresh with a token of its subject by auth_success, with its username, its role and the lifetime of the new token", async () => {
        const { client, messages } = await authenticateThenRenew();

        expect(messages[1]).toEqual({ type: "auth_success", username: "user of token-B", role: "buzzer", expires_in: RENEWED_LIFETIME_SECONDS });
        client.close();
    });
    // The two timers of a token, each with its delay for a token of the default lifetime and for the renewed one: a refresh replaces both (US-021 CA-11).
    const TOKEN_TIMERS = [
        ["US-021/CA-4 and CA-11", "token warning", "300 seconds before", TOKEN_WARNING_DELAY_MS, RENEWED_WARNING_DELAY_MS],
        ["US-021/CA-9 and CA-11", "token expiry", "at", TOKEN_EXPIRY_DELAY_MS, RENEWED_LIFETIME_SECONDS * 1000]
    ] as const;
    it.each(TOKEN_TIMERS)("%s cancels the %s of the connection and schedules a new one %s the expiry of the new token", async (_criteria, _timer, _when, delayMs, renewedDelayMs) => {
        const cancels = spyOnCancels(delayMs);

        const { client } = await authenticateThenRenew();

        expect(cancels).toHaveLength(1);
        expect(cancels[0]).toHaveBeenCalledOnce();
        expect(allDelaysScheduled()).toContain(renewedDelayMs);
        client.close();
    });
    it.each(TOKEN_TIMERS)("%s cancels the %s started by the refresh, and not the one it replaced again, when the client closes the connection", async (_criteria, _timer, _when, delayMs, renewedDelayMs) => {
        acceptRenewableTokens({ "token-B": UserRole.PLAYER });
        const replacedTimer = spyOnCancels(delayMs);
        const { client, messages } = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(messages).toHaveLength(1));
        const renewedTimer = spyOnCancels(renewedDelayMs);
        client.send(JSON.stringify({ type: "auth_refresh", token: "token-B+renewed" }));
        await vi.waitFor(() => expect(messages).toHaveLength(2));

        client.close();

        await vi.waitFor(() => expect(renewedTimer[0]).toHaveBeenCalledOnce());
        expect(renewedTimer).toHaveLength(1);
        expect(replacedTimer[0]).toHaveBeenCalledOnce();
    });
    it("US-021/CA-11 reports the token renewed with the username and the role of the connection, once", async () => {
        const { client } = await authenticateThenRenew();

        expect(mockWsEventReporter.tokenRefreshed).toHaveBeenCalledExactlyOnceWith({ username: "user of token-B", role: "buzzer" });
        client.close();
    });
    // The buzzer sends an auth_refresh with the token: it is answered by the error alone, then the connection is closed as given and its slot is freed.
    async function expectRefreshRefused(token: string, error: object, close: { code: number, reason: string }) {
        const { client, messages, closing } = await authenticateRenewable();

        client.send(JSON.stringify({ type: "auth_refresh", token }));

        await expect(closing).resolves.toEqual(close);
        expect(messages).toEqual([expect.objectContaining({ type: "auth_success" }), error]);
        await vi.waitFor(() => expect(registry.buzzer(buzzerSubOf("token-B"))).toBeUndefined());
    }
    it("US-021/CA-14 answers an auth_refresh whose token already expired by an error TOKEN_EXPIRED, then closes the connection in 4002 and frees its slot", () =>
        expectRefreshRefused("token-B+stale", { type: "error", code: "TOKEN_EXPIRED", message: "The provided token has already expired." }, { code: 4002, reason: "Token expired." }));
    it("US-021/CA-15 answers an auth_refresh whose token is invalid by an error TOKEN_INVALID, then closes the connection in 4001 and frees its slot", () =>
        expectRefreshRefused("token-B+forged", { type: "error", code: "TOKEN_INVALID", message: "The provided token is invalid." }, { code: 4001, reason: "Invalid token." }));
    it("US-021/CA-12 answers an auth_refresh whose token has another subject by an error TOKEN_MISMATCH, then closes the connection in 4001 and frees its slot", () =>
        expectRefreshRefused("token-C", { type: "error", code: "TOKEN_MISMATCH", message: "Token identity does not match the current session." }, { code: 4001, reason: "Invalid token." }));
    it.each([
        ["a buzzer", "token-B", UserRole.PLAYER, "admin"],
        ["the admin", "token-A", UserRole.ADMIN, "buzzer"]
    ] as const)("US-021/CA-13 answers an auth_refresh of %s whose token has its subject but another role by an error TOKEN_MISMATCH, then closes the connection in 4001", async (_client, token, role, otherRole) => {
        acceptRenewableTokens({ [token]: role });
        const { client, messages } = authenticateLogging(port, token);
        await vi.waitFor(() => expect(messages.map(message => message.type)).toContain("auth_success"));
        const closing = closeOf(client);

        client.send(JSON.stringify({ type: "auth_refresh", token: `${token}+${otherRole}` }));

        await expect(closing).resolves.toEqual({ code: 4001, reason: "Invalid token." });
        expect(messages.at(-1)).toEqual({ type: "error", code: "TOKEN_MISMATCH", message: "Token identity does not match the current session." });
        expect(mockWsEventReporter.tokenRefreshed).not.toHaveBeenCalled();
    });
    it("US-021/CA-13 answers an auth_refresh whose token has the subject of the connection but a role that cannot be read by an error TOKEN_MISMATCH, then closes the connection in 4001 and frees its slot", () =>
        expectRefreshRefused("token-B+roleless", { type: "error", code: "TOKEN_MISMATCH", message: "Token identity does not match the current session." }, { code: 4001, reason: "Invalid token." }));
    it("US-019/CA-17 and US-021/CA-11 sends a buzzer of a game in progress nothing but auth_success when it renews its token, reads nothing of the game again, and tells the admin nothing", async () => {
        acceptRenewableTokens({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.resumptionOf).mockReturnValue({ game_id: gameIdOf("g1"), resumption: { question_index: 3, cumulative_score: 25, status: "QUESTION_OPEN", participant_name: "Alice" } });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const adminTypes = collectTypes(admin);
        const { client: buzzer, messages } = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(messages.map(message => message.type)).toEqual(["auth_success", "game_resumed"]));
        await vi.waitFor(() => expect(adminTypes).toEqual(["buzzer_connected"]));

        buzzer.send(JSON.stringify({ type: "auth_refresh", token: "token-B+renewed" }));
        await vi.waitFor(() => expect(messages).toHaveLength(3));
        // The hub reads the frames of a socket in order: the answers to these requests tell that nothing more was sent to the buzzer and to the admin before them.
        await Promise.all([requestGameState(buzzer), requestGameState(admin)]);

        expect(messages.map(message => message.type)).toEqual(["auth_success", "game_resumed", "auth_success", "game_state_sync"]);
        expect(adminTypes).toEqual(["buzzer_connected", "game_state_sync"]);
        expect(gamePilot.resumptionOf).toHaveBeenCalledOnce();
        expect(mockParticipantResolver.resolve).toHaveBeenCalledTimes(2);
        expect(mockWsEventReporter.authenticated).toHaveBeenCalledTimes(2);
        closeAll(admin, buzzer);
    });
    it("US-019/CA-27, CA-46 and US-021/CA-11 replays nothing to a buzzer that renews its token: the replay and the media are read once, for its authentication", async () => {
        acceptRenewableTokens({ "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.resumptionOf).mockReturnValue({ game_id: gameIdOf("g1"), resumption: { question_index: 2, cumulative_score: 0, status: "QUESTION_TITLE", participant_name: "Alice" } });
        vi.mocked(gamePilot.replayOf).mockReturnValue([{ type: "question_title", ...QUESTION_TITLE }]);
        vi.mocked(gamePilot.mediaToReplay).mockReturnValue({ question_index: 2, media: "image", path: IMAGE_PATH });
        const { client, messages } = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(messages).toHaveLength(4));

        client.send(JSON.stringify({ type: "auth_refresh", token: "token-B+renewed" }));
        await requestGameState(client);

        expect(messages.map(message => message.type)).toEqual(["auth_success", "game_resumed", "question_title", "question_media", "auth_success", "game_state_sync"]);
        expect(gamePilot.replayOf).toHaveBeenCalledOnce();
        expect(gamePilot.mediaToReplay).toHaveBeenCalledOnce();
        client.close();
    });
    it("US-021/CA-10 and CA-11 sends the admin of a game in progress nothing but auth_success, with its role, when it renews its token, and reads the state of the game only once for its authentication", async () => {
        acceptRenewableTokens({ "token-A": UserRole.ADMIN });
        vi.mocked(gamePilot.adminGameState).mockResolvedValue({ game_id: gameIdOf("g1"), status: "OPEN", question_index: 0, quiz_id: quizIdOf("q1"), participants: [] });
        const { client, messages } = authenticateLogging(port, "token-A");
        await vi.waitFor(() => expect(messages.map(message => message.type)).toEqual(["auth_success", "game_state_sync"]));

        client.send(JSON.stringify({ type: "auth_refresh", token: "token-A+renewed" }));
        await vi.waitFor(() => expect(messages).toHaveLength(3));
        expect(gamePilot.adminGameState).toHaveBeenCalledOnce();
        // The hub reads the frames of a socket in order: the answer to this request tells that nothing more was sent to the admin before it.
        await requestGameState(client);

        expect(messages[2]).toEqual({ type: "auth_success", username: "user of token-A", role: "admin", expires_in: RENEWED_LIFETIME_SECONDS });
        expect(messages.slice(3).map(message => message.type)).toEqual(["game_state_sync"]);
        client.close();
    });
    it("US-021/CA-19 neither cancels nor restarts the heartbeat of a connection that renews its token", async () => {
        const cancels = spyOnCancels(HEARTBEAT_INTERVAL_MS);

        const { client } = await authenticateThenRenew();

        expect(heartbeatsScheduled()).toBe(1);
        expect(cancels).toHaveLength(1);
        expect(cancels[0]).not.toHaveBeenCalled();
        client.close();
    });
    it.each([
        ["TOKEN_EXPIRED", "token-C+stale", "The provided token has already expired.", { code: 4002, reason: "Token expired." }],
        ["TOKEN_INVALID", "token-C+forged", "The provided token is invalid.", { code: 4001, reason: "Invalid token." }]
    ])("US-021/CA-12, CA-14 and CA-15 (order decided, #172) refuses with %s, and not with TOKEN_MISMATCH, an auth_refresh whose token has another subject but would be refused with %s anyway", (code, token, message, close) =>
        expectRefreshRefused(token, { type: "error", code, message }, close));
    it("US-021/CA-21 reports an internal error, closes the connection in 1011 and frees its slot, with nothing sent, when the processing of an auth_refresh throws", async () => {
        acceptRenewableTokens({ "token-B": UserRole.PLAYER });
        const { client, messages } = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(messages).toHaveLength(1));
        mockExpirationExtractor.extract = vi.fn().mockImplementation(() => { throw new Error("the token cannot be read"); });
        const closing = closeOf(client);

        client.send(JSON.stringify({ type: "auth_refresh", token: "token-B+renewed" }));

        await expect(closing).resolves.toEqual({ code: 1011, reason: "Internal server error." });
        expect(mockWsEventReporter.internalError).toHaveBeenCalledExactlyOnceWith("127.0.0.1");
        expect(messages.map(message => message.type)).toEqual(["auth_success"]);
        expect(mockWsEventReporter.tokenRefreshed).not.toHaveBeenCalled();
        await vi.waitFor(() => expect(registry.buzzer(buzzerSubOf("token-B"))).toBeUndefined());
    });
    it("US-021/CA-1 and the précisions du jalon sends token_expiring_soon right after the auth_success of a refresh whose new token has 300 seconds left, and not before it", async () => {
        const { client, messages } = await authenticateThenRenew("token-B+short", 3);

        expect(messages.slice(1)).toEqual([
            { type: "auth_success", username: "user of token-B", role: "buzzer", expires_in: SHORT_LIFETIME_SECONDS },
            { type: "token_expiring_soon", expires_in: 300 }
        ]);
        client.close();
    });
    // The pilot throws on the message of the admin: its socket is closed with 1011 and an internal error is reported.
    async function expectAdminClosedOnInternalError(type: string) {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const closing = new Promise<{ code: number, reason: string }>(resolve => admin.once('close', (code, reason) => resolve({ code, reason: reason.toString() })));

        admin.send(JSON.stringify({ type }));

        await expect(closing).resolves.toEqual({ code: 1011, reason: "Internal server error." });
        expect(mockWsEventReporter.internalError).toHaveBeenCalledExactlyOnceWith("127.0.0.1");
    }
    async function validateWithTwoBuzzers(validation: ReturnType<GamePilot["validateAnswer"]>, failing: string[] = [], onlyType?: string) {
        vi.mocked(gamePilot.validateAnswer).mockReturnValue(validation);
        return await sendWithTwoBuzzers("admin", { type: "validate_answer" }, failing, onlyType);
    }
    it("US-012/CA-23, US-018/CA-3 sends buzz_invalidated then BUZZ_INVALIDATED to the buzzer invalidated alone, when the pilot puts the question back in play", async () => {
        const { buzzerMessages } = await invalidateWithTwoBuzzers(REOPENED_WITHOUT_CHARLIE);

        expect(buzzerMessages[1]).toEqual([BUZZ_INVALIDATED_MESSAGE, playSound("BUZZ_INVALIDATED"), GAME_STATE_SYNC]);
        expect(gamePilot.invalidateAnswer).toHaveBeenCalledOnce();
    });
    it("US-012/CA-24 sends buzz_unlocked, with the time left rounded up to the second, to the admin and to every buzzer that is not invalidated, but not to the invalidated ones", async () => {
        const { adminMessages, buzzerMessages } = await invalidateWithTwoBuzzers(REOPENED_WITHOUT_CHARLIE);

        expect(adminMessages).toEqual([BUZZ_UNLOCKED_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages[0]).toEqual([BUZZ_UNLOCKED_MESSAGE, GAME_STATE_SYNC]);
        expect(buzzerMessages[1]).not.toContainEqual(BUZZ_UNLOCKED_MESSAGE);
    });
    it("US-012/CA-24 sends in buzz_unlocked the seconds left that the pilot gives, as they are: the pilot rounds them (decision #152), not the route", async () => {
        const { adminMessages } = await invalidateWithTwoBuzzers({ ...REOPENED_WITHOUT_CHARLIE, remaining_seconds: 7 });

        expect(adminMessages[0]).toEqual({ type: "buzz_unlocked", remaining_seconds: 7 });
    });
    it("US-012/CA-13 starts the timer again with the time left, in milliseconds, when the pilot puts the question back in play", async () => {
        await invalidateWithTwoBuzzers(REOPENED_WITHOUT_CHARLIE);

        expect(delaysScheduled()).toEqual([AUTH_TIMEOUT_MS, AUTH_TIMEOUT_MS, AUTH_TIMEOUT_MS, TICK_INTERVAL_MS, 10_900]);
    });
    it("US-012/CA-13 closes the question when the timer started again expires, as it does for the first timer, and tells everyone the timer is over", async () => {
        vi.mocked(gamePilot.invalidateAnswer).mockReturnValue(REOPENED_WITHOUT_CHARLIE);
        vi.mocked(gamePilot.closeExpiredSpeedQuestion).mockReturnValue({ kind: "closed", question: SPEED_CLOSED_WITHOUT_WINNER });

        const { buzzerMessages } = await expireTimerWithTwoBuzzers("invalidate_answer", 10_900);

        expect(gamePilot.closeExpiredSpeedQuestion).toHaveBeenCalledExactlyOnceWith(OPEN_QUESTION);
        expect(buzzerMessages[0]).toContainEqual(TIMER_END_MESSAGE);
    });
    it("US-012/CA-25 sends buzz_invalidated to the last buzzer invalidated, then its result to every buzzer and the summary to the admin, but no buzz_unlocked, when the pilot closes the question", async () => {
        const outcome = await invalidateWithTwoBuzzers({ kind: "closed", invalidated_sub: buzzerSubOf("token-C"), question: SPEED_WON_BY_CHARLIE });

        expect(outcome.buzzerMessages).toEqual([
            [{ type: "question_result", correct_answer: "Pacifique", correct: false, points_earned: 0, cumulative_score: 45 }, playSound("WRONG_ANSWER"), GAME_STATE_SYNC],
            [BUZZ_INVALIDATED_MESSAGE, playSound("BUZZ_INVALIDATED"), { type: "question_result", correct_answer: "Pacifique", correct: true, points_earned: 20, cumulative_score: 55 }, playSound("CORRECT_ANSWER"), GAME_STATE_SYNC]
        ]);
        expect(outcome.adminMessages).toEqual([expect.objectContaining({ type: "question_result_summary" }), GAME_STATE_SYNC]);
        expect(delaysScheduled()).toEqual([AUTH_TIMEOUT_MS, AUTH_TIMEOUT_MS, AUTH_TIMEOUT_MS]);
    });
    it("US-012/CA-25 tells no winner as null in the summary, and reports no scores saved, when the pilot closes the question without a winner", async () => {
        const outcome = await invalidateWithTwoBuzzers({ kind: "closed", invalidated_sub: buzzerSubOf("token-C"), question: SPEED_CLOSED_WITHOUT_WINNER });

        expect(outcome.adminMessages[0]).toEqual({ type: "question_result_summary", winner: null, buzzers: [], ranking: [] });
        expect(mockWsEventReporter.scoresSaved).not.toHaveBeenCalled();
    });
    it.each<[string, ReturnType<GamePilot["invalidateAnswer"]>]>([
        ["puts the question back in play", { ...REOPENED_WITHOUT_CHARLIE, invalidated_sub: buzzerSubOf("token-Z"), invalidated_subs: [buzzerSubOf("token-Z")] }],
        ["closes the question", { kind: "closed", invalidated_sub: buzzerSubOf("token-Z"), question: SPEED_WON_BY_CHARLIE }]
    ])("US-012/CA-23 sends buzz_invalidated to nobody, and keeps every connection open, when the buzzer invalidated is gone and the pilot %s", async (_description, invalidation) => {
        const { buzzerMessages } = await invalidateWithTwoBuzzers(invalidation);

        expect(buzzerMessages.flat()).not.toContainEqual(BUZZ_INVALIDATED_MESSAGE);
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it("US-012/CA-26 sends an INVALID_STATE error to the admin alone, and starts no timer, when the pilot refuses the invalidation", async () => {
        const outcome = await invalidateWithTwoBuzzers({ kind: "invalid_state" });

        expectRefusedToTheAdminAlone(outcome);
        expect(delaysScheduled()).toEqual([AUTH_TIMEOUT_MS, AUTH_TIMEOUT_MS, AUTH_TIMEOUT_MS]);
    });
    it("US-009/CA-24 closes the socket of the admin with 1011 and reports an internal error when the pilot throws on invalidate_answer", async () => {
        vi.mocked(gamePilot.invalidateAnswer).mockImplementation(() => { throw new Error("the game cannot be written"); });

        await expectAdminClosedOnInternalError("invalidate_answer");
    });
    // The buzzer of token-B leaves while the admin and the buzzer of token-C stay: what each of them is sent, until the admin has been told that B left and, unless the
    // delay of grace of the buzzer is kept running, until that delay is over.
    async function leaveWithTwoOthersConnected(leaver: "token-B" | "token-A", invalidation: ReturnType<GamePilot["invalidateAnswer"]> | Error, graceOver = true) {
        if (invalidation instanceof Error) {
            vi.mocked(gamePilot.invalidateAnswer).mockImplementation(() => { throw invalidation; });
        } else {
            vi.mocked(gamePilot.invalidateAnswer).mockReturnValue(invalidation);
        }
        const { buzzer, other, admin, adminMessages, otherMessages } = await connectBuzzerBesideTwoOthers();
        const leaving = leaver === "token-B" ? buzzer : admin;
        const closed = new Promise<void>(resolve => leaving.once("close", () => resolve()));

        const answeredBeforeLeaving = vi.mocked(gamePilot.announceAllAnswered).mock.calls.length;
        leaving.close();
        await closed;
        await vi.waitFor(() => expect(mockWsEventReporter.disconnected).toHaveBeenCalledOnce());
        if (graceOver) {
            expireHolderGrace();
        }
        // What the hub sent while the connection closed comes before the answer to a request made after it.
        const staying = leaver === "token-B" ? [{ client: other, messages: otherMessages }, { client: admin, messages: adminMessages }] : [{ client: other, messages: otherMessages }];
        staying.forEach(({ client }) => client.send(JSON.stringify({ type: "request_game_state" })));
        await Promise.all(staying.map(({ messages }) => vi.waitFor(() => expect(messages).toContain("game_state_sync"))));

        [buzzer, other, admin].forEach(client => client.close());
        return { adminMessages, otherMessages, answeredBeforeLeaving };
    }
    async function closeAndWait(client: WebSocket) {
        const closed = new Promise<void>(resolve => client.once("close", () => resolve()));
        client.close();
        await closed;
    }
    // The buzzer of token-B connects, then the buzzer of token-C and the admin: the types of what the last two are sent from then on.
    async function connectBuzzerBesideTwoOthers() {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER, "token-C": UserRole.PLAYER });
        const { client: buzzer } = await connectAuthenticated(port, "token-B");
        const { client: other } = await connectAuthenticated(port, "token-C");
        const { client: admin } = await connectAuthenticated(port, "token-A");
        return { buzzer, other, admin, adminMessages: collectTypes(admin), otherMessages: collectTypes(other) };
    }
    // The callbacks of the delays of grace handed to the scheduler so far, in the order of the calls.
    function holderGraceCallbacks(): (() => void)[] {
        return vi.mocked(mockScheduler.schedule).mock.calls.filter(([, delayMs]) => delayMs === HOLDER_GRACE_MS).map(([callback]) => callback);
    }
    // The latest delay of grace is over.
    function expireHolderGrace() {
        holderGraceCallbacks().at(-1)?.();
    }
    const REOPENED_WITHOUT_BOB = { ...REOPENED_WITHOUT_CHARLIE, invalidated_sub: buzzerSubOf("token-B"), invalidated_subs: [buzzerSubOf("token-B")] };
    it("US-012/CA-26a invalidates the answer of the buzzer that leaves, and sends buzz_unlocked to the admin and to the buzzers left, when the pilot puts the question back in play", async () => {
        const { adminMessages, otherMessages } = await leaveWithTwoOthersConnected("token-B", REOPENED_WITHOUT_BOB);

        expect(gamePilot.invalidateAnswer).toHaveBeenCalledExactlyOnceWith(buzzerSubOf("token-B"));
        expect(adminMessages).toContain("buzz_unlocked");
        expect(otherMessages).toContain("buzz_unlocked");
        expect(delaysScheduled()).toContain(10_900);
    });
    it("US-012/CA-26a sends the summary to the admin when the pilot closes the question for the buzzer that leaves", async () => {
        const { adminMessages, otherMessages } = await leaveWithTwoOthersConnected("token-B", { kind: "closed", invalidated_sub: buzzerSubOf("token-B"), question: SPEED_CLOSED_WITHOUT_WINNER });

        expect(adminMessages).toContain("question_result_summary");
        expect(otherMessages).not.toContain("buzz_unlocked");
    });
    it("US-012/CA-26a sends nothing more than the departure, and reports no error, when the buzzer that leaves does not hold the question", async () => {
        const { adminMessages, otherMessages } = await leaveWithTwoOthersConnected("token-B", { kind: "invalid_state" });

        expect(adminMessages).not.toContain("buzz_unlocked");
        expect(adminMessages).not.toContain("error");
        expect(otherMessages).not.toContain("buzz_unlocked");
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    });
    it("US-012/CA-26a reports an internal error, and still asks the pilot whether everyone answered, when the pilot throws while freeing the question of the buzzer that leaves", async () => {
        const { answeredBeforeLeaving } = await leaveWithTwoOthersConnected("token-B", new Error("the game cannot be written"));

        expect(mockWsEventReporter.internalError).toHaveBeenCalledOnce();
        expect(vi.mocked(gamePilot.announceAllAnswered).mock.calls.length).toBe(answeredBeforeLeaving + 1);
    });
    it("US-012/CA-26a invalidates nothing and sends nothing to anyone, and starts a delay of grace of 5 seconds, while the buzzer that left has not been away for 5 seconds", async () => {
        const { adminMessages, otherMessages } = await leaveWithTwoOthersConnected("token-B", REOPENED_WITHOUT_BOB, false);

        expect(gamePilot.invalidateAnswer).not.toHaveBeenCalled();
        expect(allDelaysScheduled().filter(delayMs => delayMs === HOLDER_GRACE_MS)).toHaveLength(1);
        expect(adminMessages).not.toContain("buzz_unlocked");
        expect(otherMessages).not.toContain("buzz_unlocked");
    });
    it("US-012/CA-26b invalidates nothing when the buzzer that left connects again before its delay of grace is over", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.invalidateAnswer).mockReturnValue(REOPENED_WITHOUT_BOB);
        const { client: first } = await connectAuthenticated(port, "token-B");
        await closeAndWait(first);
        await vi.waitFor(() => expect(mockWsEventReporter.disconnected).toHaveBeenCalledOnce());

        const { client: second } = await connectAuthenticated(port, "token-B");
        expireHolderGrace();

        expect(gamePilot.invalidateAnswer).not.toHaveBeenCalled();
        second.close();
    });
    it("US-012/CA-26b sends nothing more to the admin and to the other buzzers than the departure and the return of the buzzer that left when its delay of grace is over", async () => {
        vi.mocked(gamePilot.invalidateAnswer).mockReturnValue(REOPENED_WITHOUT_BOB);
        const { buzzer: first, other, admin, adminMessages, otherMessages } = await connectBuzzerBesideTwoOthers();
        await closeAndWait(first);
        await vi.waitFor(() => expect(adminMessages).toContain("buzzer_disconnected"));
        const { client: second } = await connectAuthenticated(port, "token-B");
        await vi.waitFor(() => expect(adminMessages).toContain("buzzer_connected"));

        expireHolderGrace();
        [admin, other].forEach(client => client.send(JSON.stringify({ type: "request_game_state" })));
        await Promise.all([adminMessages, otherMessages].map(messages => vi.waitFor(() => expect(messages).toContain("game_state_sync"))));

        expect(adminMessages).toEqual(["buzzer_disconnected", "buzzer_connected", "game_state_sync"]);
        expect(otherMessages).toEqual(["game_state_sync"]);
        [second, other, admin].forEach(client => client.close());
    });
    it("US-012/CA-26b starts a new delay of grace of 5 seconds, and cancels the first, when the buzzer that came back leaves again", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        const cancels = spyOnCancels(HOLDER_GRACE_MS);
        const { client: first } = await connectAuthenticated(port, "token-B");
        await closeAndWait(first);
        await vi.waitFor(() => expect(mockWsEventReporter.disconnected).toHaveBeenCalledTimes(1));
        const { client: second } = await connectAuthenticated(port, "token-B");

        await closeAndWait(second);
        await vi.waitFor(() => expect(mockWsEventReporter.disconnected).toHaveBeenCalledTimes(2));

        expect(cancels).toHaveLength(2);
        expect(cancels[0]).toHaveBeenCalledOnce();
        expect(cancels[1]).not.toHaveBeenCalled();
    });
    it.each<[AdminDecision, ReturnType<GamePilot["validateAnswer"]> | ReturnType<GamePilot["invalidateAnswer"]>, "validateAnswer" | "invalidateAnswer"]>([
        ["validate_answer", { kind: "validated", question: SPEED_WON_BY_CHARLIE }, "validateAnswer"],
        ["invalidate_answer", REOPENED_WITHOUT_CHARLIE, "invalidateAnswer"]
    ])("US-012/CA-26c cancels the delay of grace of the buzzer that left when the admin sends %s and the pilot accepts it", async (type, outcome, method) => {
        const cancels = spyOnCancels(HOLDER_GRACE_MS);

        await adminDecidesWhileBuzzerIsAway(type, outcome, method);

        // The delay of grace is the first timer of 5 s; the question put back in play by an invalidation starts its ticks, which are 5 s too, after it.
        expect(cancels).toHaveLength(type === "invalidate_answer" ? 2 : 1);
        expect(cancels[0]).toHaveBeenCalledOnce();
    });
    it.each<[AdminDecision, "validateAnswer" | "invalidateAnswer"]>([["validate_answer", "validateAnswer"], ["invalidate_answer", "invalidateAnswer"]])(
        "US-012/CA-26c keeps the delay of grace of the buzzer that left when the pilot refuses %s", async (type, method) => {
        const cancels = spyOnCancels(HOLDER_GRACE_MS);

        await adminDecidesWhileBuzzerIsAway(type, { kind: "invalid_state" }, method);

        expect(cancels).toHaveLength(1);
        expect(cancels[0]).not.toHaveBeenCalled();
    });
    type AdminDecision = "validate_answer" | "invalidate_answer";
    async function adminDecidesWhileBuzzerIsAway(type: AdminDecision, outcome: object, method: "validateAnswer" | "invalidateAnswer") {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        const { client: buzzer } = await connectAuthenticated(port, "token-B");
        const { client: admin } = await connectAuthenticated(port, "token-A");
        await closeAndWait(buzzer);
        await vi.waitFor(() => expect(mockWsEventReporter.disconnected).toHaveBeenCalledOnce());
        (gamePilot[method] as ReturnType<typeof vi.fn>).mockReturnValue(outcome);

        await sendThenRequestGameState(admin, JSON.stringify({ type }));
        admin.close();
    }
    it("US-012/CA-26a does not invalidate anything when the admin leaves", async () => {
        await leaveWithTwoOthersConnected("token-A", REOPENED_WITHOUT_BOB);

        expect(gamePilot.invalidateAnswer).not.toHaveBeenCalled();
    });
    it("US-012/CA-26a does not invalidate anything when the connection of the buzzer is replaced by a new one", async () => {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        const { client: first } = await connectAuthenticated(port, "token-B");
        const replaced = new Promise<number>(resolve => first.once("close", code => resolve(code)));

        const { client: second } = await connectAuthenticated(port, "token-B");

        await expect(replaced).resolves.toBe(4004);
        expect(gamePilot.invalidateAnswer).not.toHaveBeenCalled();
        second.close();
    });
    async function invalidateWithTwoBuzzers(invalidation: ReturnType<GamePilot["invalidateAnswer"]>, failing: string[] = [], onlyType?: string) {
        vi.mocked(gamePilot.invalidateAnswer).mockReturnValue(invalidation);
        return await sendWithTwoBuzzers("admin", { type: "invalidate_answer" }, failing, onlyType);
    }
    async function triggerTitleWithTwoBuzzers(announcement: ReturnType<GamePilot["announceTitle"]>) {
        vi.mocked(gamePilot.announceTitle).mockReturnValue(announcement);
        return await sendWithTwoBuzzers("admin", { type: "trigger_title" });
    }
    // The admin and two buzzers are connected; the admin sends the trigger; the timers go off as the given step does it; then each client asks for the game state.
    // The pilot answers the trigger as the test set it before.
    async function triggerThenFireTimers(trigger: string, fireTimers: () => Promise<void>) {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER, "token-C": UserRole.PLAYER });
        const buzzers = [(await connectAuthenticated(port, "token-B")).client, (await connectAuthenticated(port, "token-C")).client];
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const closeCodes: Array<number | undefined> = [undefined, undefined];
        buzzers.forEach((client, index) => client.once("close", code => { closeCodes[index] = code; }));
        const receptions = [admin, ...buzzers].map(client => receiveUntilStateOrClose(client));

        admin.send(JSON.stringify({ type: trigger }));
        await fireTimers();
        [admin, ...buzzers].filter(client => client.readyState === WebSocket.OPEN).forEach(client => client.send(JSON.stringify({ type: "request_game_state" })));
        const [adminMessages, ...buzzerMessages] = await Promise.all(receptions);

        [admin, ...buzzers].forEach(client => client.close());
        return { adminMessages, buzzerMessages, closeCodes };
    }
    // The timer of the given delay expires. The sockets of the subjects given throw on the next message they are sent: the one of the timer.
    async function expireTimerWithTwoBuzzers(trigger: string, delayMs: number, failing: string[] = [], onlyType?: string) {
        return await triggerThenFireTimers(trigger, async () => {
            await vi.waitFor(() => expect(delaysScheduled()).toContain(delayMs));
            failNextSend(failing, onlyType);
            vi.mocked(mockScheduler.schedule).mock.calls.at(-1)?.[0]();
        });
    }
    // The callbacks of the ticks handed to the scheduler so far, in the order of the calls, the delays of grace of the holders of a SPEED question left out when a tick is read.
    function tickCallbacks(): Array<() => void> {
        return vi.mocked(mockScheduler.schedule).mock.calls.filter(([, delayMs]) => delayMs === TICK_INTERVAL_MS).map(([callback]) => callback);
    }
    // The pilot answers the trigger as given; the given number of ticks go off one after the other, each scheduled by the one before.
    async function tickWithTwoBuzzers(trigger: string, announcement?: ReturnType<GamePilot["announceTitle"]>, revelation?: ReturnType<GamePilot["revealChoices"]>, ticks = 1, invalidation?: ReturnType<GamePilot["invalidateAnswer"]>) {
        if (announcement !== undefined) {
            vi.mocked(gamePilot.announceTitle).mockReturnValue(announcement);
        }
        if (revelation !== undefined) {
            vi.mocked(gamePilot.revealChoices).mockReturnValue(revelation);
        }
        if (invalidation !== undefined) {
            vi.mocked(gamePilot.invalidateAnswer).mockReturnValue(invalidation);
        }
        return await triggerThenFireTimers(trigger, async () => {
            for (let tick = 0; tick < ticks; tick++) {
                await vi.waitFor(() => expect(tickCallbacks()).toHaveLength(tick + 1));
                tickCallbacks().at(tick)?.();
            }
        });
    }
    // A buzzer and the admin are connected; the admin sends the trigger, which starts a timer of the given delay, and leaves; the timer expires; resolves with what
    // the buzzer received up to a message of the given type.
    // The buzzer asks for the game state once the timer expired, and what it received up to the answer is what the timer sent it: the messages go out in order.
    async function expireTimerAfterTheAdminLeft(trigger: string, delayMs: number) {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        const { client: buzzer } = await connectAuthenticated(port, "token-B");
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const reception = receiveUntil(buzzer, "game_state_sync");
        admin.send(JSON.stringify({ type: trigger }));
        await vi.waitFor(() => expect(delaysScheduled()).toContain(delayMs));
        const expire = vi.mocked(mockScheduler.schedule).mock.calls.at(-1)?.[0];
        admin.close();
        await vi.waitFor(() => expect(registry.admin()).toBeUndefined());
        expire?.();
        buzzer.send(JSON.stringify({ type: "request_game_state" }));

        const received = await reception;
        buzzer.close();
        return received;
    }
    // The subject token-A is the admin's in every test of two buzzers: the registry keeps the admin apart from the buzzers.
    // The first message sent to them throws, or, when a type is given, the messages of that type do and the others go out as usual.
    function failNextSend(subs: string[], onlyType?: string) {
        const connectionOf = (sub: string) => (sub === "token-A" ? registry.admin() : registry.buzzer(buzzerSubOf(sub))) as { ws: WebSocket };
        subs.forEach(sub => {
            const { ws } = connectionOf(sub);
            if (onlyType === undefined) {
                vi.spyOn(ws, "send").mockImplementationOnce(() => { throw new Error("socket broken"); });
                return;
            }
            const send = ws.send.bind(ws) as (data: string) => void;
            vi.spyOn(ws, "send").mockImplementation((data: unknown) => {
                if (String(data).includes(`"type":"${onlyType}"`)) {
                    throw new Error("socket broken");
                }
                send(String(data));
            });
        });
    }
    async function triggerChoicesWithTwoBuzzers(revelation: ReturnType<GamePilot["revealChoices"]>) {
        vi.mocked(gamePilot.revealChoices).mockReturnValue(revelation);
        return await sendWithTwoBuzzers("admin", { type: "trigger_choices" });
    }
    async function triggerCorrectionWithTwoBuzzers(correction: ReturnType<GamePilot["correctQuestion"]>, failing: string[] = [], onlyType?: string) {
        vi.mocked(gamePilot.correctQuestion).mockReturnValue(correction);
        return await sendWithTwoBuzzers("admin", { type: "trigger_correction" }, failing, onlyType);
    }
    async function triggerIntermediateRankingWithTwoBuzzers(outcome: Awaited<ReturnType<GamePilot["intermediateRanking"]>>) {
        vi.mocked(gamePilot.intermediateRanking).mockResolvedValue(outcome);
        return await sendWithTwoBuzzers("admin", { type: "trigger_intermediate_ranking" });
    }
    async function triggerMediaWithTwoBuzzers(media: unknown, lookup: ReturnType<GamePilot["announceMedia"]>, failing: string[] = []) {
        vi.mocked(gamePilot.announceMedia).mockReturnValue(lookup);
        return await sendWithTwoBuzzers("admin", { type: "trigger_media", media }, failing);
    }
    async function triggerNextQuestionWithTwoBuzzers(move: Awaited<ReturnType<GamePilot["moveToNextQuestion"]>>) {
        vi.mocked(gamePilot.moveToNextQuestion).mockResolvedValue(move);
        return await sendWithTwoBuzzers("admin", { type: "trigger_next_question" });
    }
    // The admin reveals the choices, which starts a timer whose cancellation is the spy, then asks for the correction, which the pilot answers as given.
    async function revealChoicesThenCorrect(correct: GamePilot["correctQuestion"], timerCancel: () => void, tickCancel: () => void = () => { }) {
        acceptAnyToken({ "token-A": UserRole.ADMIN });
        vi.mocked(mockScheduler.schedule).mockImplementation((_callback, delayMs) => ({ cancel: delayMs === 20_000 ? timerCancel : delayMs === TICK_INTERVAL_MS ? tickCancel : () => { } }));
        vi.mocked(gamePilot.revealChoices).mockReturnValue({ kind: "revealed", question: QUESTION_CHOICES, open: OPEN_QUESTION });
        vi.mocked(gamePilot.correctQuestion).mockImplementation(correct);
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const reception = receiveUntil(admin, "game_state_sync");

        admin.send(JSON.stringify({ type: "trigger_choices" }));
        admin.send(JSON.stringify({ type: "trigger_correction" }));
        admin.send(JSON.stringify({ type: "request_game_state" }));
        await reception;
        return { admin };
    }
    async function buzzWithTwoBuzzers(outcome: ReturnType<GamePilot["buzz"]>, failing: string[] = [], onlyType?: string) {
        vi.mocked(gamePilot.buzz).mockReturnValue(outcome);
        return await sendWithTwoBuzzers("buzzer", { type: "buzz" }, failing, onlyType);
    }
    // The admin opens a SPEED question, which starts a timer whose cancellation is the spy, then a buzzer buzzes, which the pilot answers as given.
    async function openSpeedQuestionThenBuzz(outcome: ReturnType<GamePilot["buzz"]>, timerCancel: () => void, tickCancel: () => void = () => { }) {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        vi.mocked(mockScheduler.schedule).mockImplementation((_callback, delayMs) => ({ cancel: delayMs === 15_000 ? timerCancel : delayMs === TICK_INTERVAL_MS ? tickCancel : () => { } }));
        vi.mocked(gamePilot.announceTitle).mockReturnValue({ kind: "opened", question: QUESTION_OPEN, open: OPEN_QUESTION });
        vi.mocked(gamePilot.buzz).mockReturnValue(outcome);
        const { client: buzzer } = await connectAuthenticated(port, "token-B");
        const { client: admin } = await connectAuthenticated(port, "token-A");

        admin.send(JSON.stringify({ type: "trigger_title" }));
        await vi.waitFor(() => expect(delaysScheduled()).toContain(15_000));
        buzzer.send(JSON.stringify({ type: "buzz" }));
        return { admin, buzzer };
    }
    async function answerWithTwoBuzzers(recording: ReturnType<GamePilot["recordAnswer"]>, value: unknown = "A", failing: string[] = [], onlyType?: string) {
        vi.mocked(gamePilot.recordAnswer).mockReturnValue(recording);
        return await sendWithTwoBuzzers("buzzer", { type: "answer", value }, failing, onlyType);
    }
    // An admin and two buzzers are connected; the admin or the first buzzer sends the message, then each client asks for the game state:
    // the hub handles the messages of a socket in order, so what a client received up to its game_state_sync is all it was sent before.
    // The sockets of the subjects given throw on the next message they are sent: the one that the sender triggers.
    async function sendWithTwoBuzzers(sender: "admin" | "buzzer", message: object, failing: string[] = [], onlyType?: string) {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER, "token-C": UserRole.PLAYER });
        const first = (await connectAuthenticated(port, "token-B")).client;
        const second = (await connectAuthenticated(port, "token-C")).client;
        const { client: admin } = await connectAuthenticated(port, "token-A");
        const closeCodes: Array<number | undefined> = [undefined, undefined];
        [first, second].forEach((client, index) => client.once("close", code => { closeCodes[index] = code; }));
        const adminReception = receiveUntilStateOrClose(admin);
        const firstReception = receiveUntilStateOrClose(first);
        const secondReception = receiveUntilStateOrClose(second);
        const [sending, sendingReception] = sender === "admin" ? [admin, adminReception] : [first, firstReception];
        failNextSend(failing, onlyType);

        sending.send(JSON.stringify(message));
        sending.send(JSON.stringify({ type: "request_game_state" }));
        await sendingReception;
        [admin, first, second].filter(client => client !== sending && client.readyState === WebSocket.OPEN).forEach(client => client.send(JSON.stringify({ type: "request_game_state" })));
        const [adminMessages, firstMessages, secondMessages] = await Promise.all([adminReception, firstReception, secondReception]);

        [admin, first, second].forEach(client => client.close());
        return { adminMessages, buzzerMessages: [firstMessages, secondMessages], closeCodes };
    }
    // A client whose first message is the one given is closed with 4001 (US-009/CA-10 and CA-11), and a buzzer connected is sent nothing but its game_state_sync.
    async function expectClosedBeforeAuthentication(message: object) {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        const { client: buzzer } = await connectAuthenticated(port, "token-B");
        const buzzerTypes = collectTypes(buzzer);
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        const closing = closeOf(client);
        client.once('open', () => client.send(JSON.stringify(message)));

        await expect(closing).resolves.toEqual({ code: 4001, reason: "Invalid token." });
        await requestGameState(buzzer);
        expect(buzzerTypes).toEqual(["game_state_sync"]);
        buzzer.close();
    }
    // The admin received the error and the buzzers nothing but their game_state_sync.
    function expectRefusedToTheAdminAlone({ adminMessages, buzzerMessages }: { adminMessages: unknown[], buzzerMessages: unknown[] }, error: object = INVALID_STATE_MESSAGE) {
        expect(adminMessages).toEqual([error, GAME_STATE_SYNC]);
        expect(buzzerMessages).toEqual([[GAME_STATE_SYNC], [GAME_STATE_SYNC]]);
    }
    // The scheduler hands out one cancel spy per timer of the delay given, in the order of the timers; the other timers cancel nothing.
    function spyOnCancels(timerDelayMs: number): ReturnType<typeof vi.fn>[] {
        const cancels: ReturnType<typeof vi.fn>[] = [];
        vi.mocked(mockScheduler.schedule).mockImplementation((_callback, delayMs) => {
            if (delayMs !== timerDelayMs) {
                return { cancel: () => { } };
            }
            const cancel = vi.fn();
            cancels.push(cancel);
            return { cancel };
        });
        return cancels;
    }
    // The connection stops answering: three ticks of its heartbeat ping it, the fourth closes it; resolves once the client sees the closing.
    async function closeByHeartbeat(client: WebSocket): Promise<void> {
        const closing = new Promise<void>(resolve => client.once("close", () => resolve()));
        [1, 2, 3, 4].forEach(() => tickLastHeartbeat());
        await closing;
    }
    // The tick of the latest heartbeat timer handed to the scheduler: the one of the connection that authenticated last, or the next one of its chain.
    function tickLastHeartbeat() {
        const ticks = vi.mocked(mockScheduler.schedule).mock.calls.filter(([, delayMs]) => delayMs === HEARTBEAT_INTERVAL_MS);
        ticks.at(-1)?.[0]();
    }
    // The heartbeats started so far: the timers whose delay is the interval of the heartbeat.
    function heartbeatsScheduled(): number {
        return allDelaysScheduled().filter(delayMs => delayMs === HEARTBEAT_INTERVAL_MS).length;
    }
    // The callbacks of the token warnings handed to the scheduler so far, in the order of the calls.
    function tokenWarningCallbacks(): (() => void)[] {
        return vi.mocked(mockScheduler.schedule).mock.calls.filter(([, delayMs]) => delayMs === TOKEN_WARNING_DELAY_MS).map(([callback]) => callback);
    }
    // The callbacks of the token expiries handed to the scheduler so far, in the order of the calls: the timers whose delay is the lifetime of a token of the default lifetime.
    function tokenExpiryCallbacks(): (() => void)[] {
        return vi.mocked(mockScheduler.schedule).mock.calls.filter(([, delayMs]) => delayMs === TOKEN_EXPIRY_DELAY_MS).map(([callback]) => callback);
    }
    // The token warnings started so far: the timers whose delay is the one of a token of the default lifetime.
    function tokenWarningsScheduled(): number {
        return tokenWarningCallbacks().length;
    }
    // The delay of every callback handed to the scheduler so far, in the order of the calls.
    function allDelaysScheduled(): unknown[] {
        return vi.mocked(mockScheduler.schedule).mock.calls.map(([, delayMs]) => delayMs);
    }
    // The same, but the heartbeats and the token timers: the questions and the authentication have delays of their own, which no question shares with them.
    function delaysScheduled(): unknown[] {
        return allDelaysScheduled().filter(delayMs => ![HEARTBEAT_INTERVAL_MS, TOKEN_WARNING_DELAY_MS, TOKEN_EXPIRY_DELAY_MS, SHORT_LIFETIME_SECONDS * 1000].includes(delayMs as number));
    }
    // A client of the given role authenticates and sends the raw text; resolves with the types received up to its game_state_sync.
    async function sendAsAuthenticated(role: UserRole, raw: string): Promise<string[]> {
        acceptAnyToken({ "token-X": role });
        const { client } = await connectAuthenticated(port, "token-X");
        try {
            return await sendThenRequestGameState(client, raw);
        } finally {
            client.close();
        }
    }
    // The message is ignored: nothing comes back, the socket stays open (the game_state_sync still arrives), one warning with the reason is reported.
    async function expectIgnored(role: UserRole, raw: string, reason: IgnoredMessageReason) {
        const received = await sendAsAuthenticated(role, raw);
        expect(received).toEqual(["game_state_sync"]);
        expect(mockWsEventReporter.messageIgnored).toHaveBeenCalledExactlyOnceWith("127.0.0.1", reason);
        expect(mockWsEventReporter.internalError).not.toHaveBeenCalled();
    }
    // The admin of token-A authenticates (the buzzer of token-B may connect later) while the pilot is still reading the state of the game: the read ends when `reading` is resolved.
    async function authenticateAdminWhileReading() {
        acceptAnyToken({ "token-A": UserRole.ADMIN, "token-B": UserRole.PLAYER });
        const reading = deferred<GameState | undefined>();
        vi.mocked(gamePilot.adminGameState).mockReturnValue(reading.promise);
        const admin = authenticateLogging(port, "token-A");
        await vi.waitFor(() => expect(gamePilot.adminGameState).toHaveBeenCalled());
        return { reading, admin };
    }
    // The buzzer of token-B authenticates, then renews its token with the given one (a longer one by default); resolves with its client and its messages once the answer to the renewal is received.
    async function authenticateThenRenew(renewal = "token-B+renewed", messagesExpected = 2) {
        acceptRenewableTokens({ "token-B": UserRole.PLAYER });
        const { client, messages } = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(messages).toHaveLength(1));
        client.send(JSON.stringify({ type: "auth_refresh", token: renewal }));
        await vi.waitFor(() => expect(messages).toHaveLength(messagesExpected));
        return { client, messages };
    }
    // The buzzer of token-B authenticates with a token it can renew; resolves with its client, its messages and the closing of its connection once auth_success is received.
    async function authenticateRenewable() {
        acceptRenewableTokens({ "token-B": UserRole.PLAYER });
        const { client, messages } = authenticateLogging(port, "token-B");
        await vi.waitFor(() => expect(messages).toHaveLength(1));
        return { client, messages, closing: closeOf(client) };
    }
    // The tokens of the roles are accepted, and so is the same token with a "+renewed" suffix: it has the subject of the token and a longer lifetime, as a token issued again for the same account.
    // With a "+short" suffix it lasts 300 seconds. With a "+stale" suffix the token has the subject of the token and is expired; with a "+forged" suffix its signature is invalid.
    // Its role is the one given for its subject; with a "+admin" or a "+buzzer" suffix it is the role of the suffix, and with a "+roleless" suffix it cannot be read.
    function acceptRenewableTokens(roles: Record<string, UserRole>) {
        acceptAnyToken(roles);
        mockTokenValidator.inspectToken = vi.fn().mockImplementation((token: string) => token.endsWith("+stale") ? { valid: false, reason: "expired" } : { valid: !token.endsWith("+forged"), reason: token.endsWith("+forged") ? "invalid" : "valid" });
        mockSubjectExtractor.extract = vi.fn().mockImplementation((token: string) => token.split("+")[0]);
        mockTokenDecoder.decode = vi.fn().mockImplementation((token: string) => {
            const [subject = "", suffix] = token.split("+");
            return suffix === "roleless" ? undefined : { role: fromRoleLabel(suffix) ?? roles[subject] };
        });
        mockExpirationExtractor.extract = vi.fn().mockImplementation((token: string) => FROZEN_NOW_SECONDS + (token.endsWith("+renewed") ? RENEWED_LIFETIME_SECONDS : token.endsWith("+short") ? SHORT_LIFETIME_SECONDS : TOKEN_LIFETIME_SECONDS));
    }
    // A buzzer that reconnects to a game in progress, whose question has an image that the pilot replays.
    function resumeWithAnImageToReplay(): void {
        acceptAnyToken({ "token-B": UserRole.PLAYER });
        vi.mocked(gamePilot.resumptionOf).mockReturnValue({ game_id: gameIdOf("g1"), resumption: { question_index: 2, cumulative_score: 25, status: "OPEN", participant_name: "Alice" } });
        vi.mocked(gamePilot.mediaToReplay).mockReturnValue({ question_index: 2, media: "image", path: IMAGE_PATH });
    }
    // Every token is valid, is its own subject, and resolves to a participant with the role given for it.
    function acceptAnyToken(roles: Record<string, UserRole>) {
        mockTokenValidator.inspectToken = vi.fn().mockReturnValue({ valid: true, reason: "valid" });
        mockSubjectExtractor.extract = vi.fn().mockImplementation((token: string) => token);
        mockParticipantResolver.resolve = vi.fn().mockImplementation((sub: string) => ({ username: `user of ${sub}`, role: roles[sub] }));
    }
    afterEach(async () => {
        await server.stop();
    });
});

const FINAL_RANKING = [
    { rank: 1, participant_name: "Alice", cumulative_score: 20, total_time_ms: 1500, buzzer_username: "quiz_buzzer_01" },
    { rank: 2, participant_name: "Bob", cumulative_score: 0, total_time_ms: 0, buzzer_username: null }
];
const QUESTION_TITLE = { question_index: 2, question_type: "MCQ" as const, title: "Quelle est la capitale de la France ?", time_limit: 30 };
const QUESTION_TITLE_MESSAGE = { type: "question_title", ...QUESTION_TITLE };
const QUESTION_OPEN = { question_index: 2, question_type: "SPEED" as const, title: "Quel est le plus grand ocean du monde ?", started_at: "2026-11-29T10:00:00.000Z", time_limit: 15 };
const QUESTION_OPEN_MESSAGE = { type: "question_open", ...QUESTION_OPEN };
const AUTH_TIMEOUT_MS = 60_000;
const HOLDER_GRACE_MS = 5_000;
const TICK_INTERVAL_MS = 5_000;
const TIMER_TICK_10 = { type: "timer_tick", remaining_seconds: 10 };
const FROZEN_NOW_SECONDS = new Date("2026-04-02T14:32:07").getTime() / 1000;
const TOKEN_LIFETIME_SECONDS = 3600;
const RENEWED_LIFETIME_SECONDS = 7200;
const SHORT_LIFETIME_SECONDS = 300;
const RENEWED_WARNING_DELAY_MS = (RENEWED_LIFETIME_SECONDS - 300) * 1000;
// The delay of the warning that a token of the default lifetime gets: 300 seconds before it expires.
const TOKEN_WARNING_DELAY_MS = (TOKEN_LIFETIME_SECONDS - 300) * 1000;
// The delay of the expiry of a token of the default lifetime: its whole lifetime, exp - now.
const TOKEN_EXPIRY_DELAY_MS = TOKEN_LIFETIME_SECONDS * 1000;
const HEARTBEAT_INTERVAL_MS = 30_000;
const GAME_ID = gameIdOf("019d9a00-0000-7000-8000-000000000001");
const QUESTION_CHOICES = { question_index: 2, choices: ["Paris", "Lyon", "Marseille", "Toulouse"], started_at: "2026-11-29T10:00:00.000Z", time_limit: 20 };
const QUESTION_CHOICES_MESSAGE = { type: "question_choices", ...QUESTION_CHOICES };
// The question the pilot says a timer is started for: the one of the messages above.
const OPEN_QUESTION = { game_id: GAME_ID, question_index: 2 };
const TIMER_END_MESSAGE = { type: "timer_end" };
// The message that tells a buzzer to play the system sound: it follows the message of the event, on the same connection (US-018).
const playSound = (soundId: string) => ({ type: "play_system_sound", sound_id: soundId });
const RECORDED_ANSWER = { kind: "recorded" as const, participant_order: participantOrderOf(2), participant_name: "Bob", answer: "A" as const, time_ms: 4230 };
const PLAYER_ANSWERED_MESSAGE = { type: "player_answered", participant_order: participantOrderOf(2), participant_name: "Bob", answer: "A", time_ms: 4230 };
const LOCKED_ON_CHARLIE = { kind: "locked" as const, game_id: GAME_ID, question_index: 2, participant_order: participantOrderOf(3), participant_name: "Charlie", time_ms: 4100, remaining_seconds: 11 };
const IGNORED_BUZZ = { kind: "ignored" as const, reason: "UNKNOWN_PARTICIPANT" as const, game_id: GAME_ID, participant_order: null };
const BUZZ_ACCEPTED_MESSAGE = { type: "buzz_accepted", remaining_seconds: 11 };
const BUZZ_LOCKED_MESSAGE = { type: "buzz_locked", buzzer_username: "user of token-B", participant_order: participantOrderOf(3), participant_name: "Charlie", remaining_seconds: 11 };
const SPEED_CLOSED_WITHOUT_WINNER = { game_id: GAME_ID, question_index: 2, correct_answer: "Pacifique", winner: null, buzzers: [], results: [], ranking: [] };
const SPEED_WON_BY_CHARLIE = {
    game_id: GAME_ID, question_index: 2, correct_answer: "Pacifique",
    winner: { participant_order: participantOrderOf(3), participant_name: "Charlie", status: "winner" as const, time_ms: 4100, points_earned: 20, cumulative_score: 55 },
    buzzers: [
        { participant_order: participantOrderOf(1), participant_name: "Alice", status: "invalidated" as const, time_ms: 15000, points_earned: 0, cumulative_score: 45 },
        { participant_order: participantOrderOf(3), participant_name: "Charlie", status: "winner" as const, time_ms: 4100, points_earned: 20, cumulative_score: 55 }
    ],
    results: [
        { buzzer_sub: buzzerSubOf("token-B"), correct: false, points_earned: 0, cumulative_score: 45 },
        { buzzer_sub: buzzerSubOf("token-C"), correct: true, points_earned: 20, cumulative_score: 55 },
        { buzzer_sub: buzzerSubOf("token-Z"), correct: false, points_earned: 0, cumulative_score: 25 },
        { buzzer_sub: null, correct: false, points_earned: 0, cumulative_score: 0 }
    ],
    ranking: [
        { rank: 1, participant_name: "Charlie", cumulative_score: 55, total_time_ms: 14100 },
        { rank: 2, participant_name: "Alice", cumulative_score: 45, total_time_ms: 20000 }
    ]
};
const REOPENED_WITHOUT_CHARLIE = { kind: "reopened" as const, invalidated_sub: buzzerSubOf("token-C"), invalidated_subs: [buzzerSubOf("token-C")], remaining_ms: 10_900, remaining_seconds: 11, open: OPEN_QUESTION };
const BUZZ_INVALIDATED_MESSAGE = { type: "buzz_invalidated" };
const BUZZ_UNLOCKED_MESSAGE = { type: "buzz_unlocked", remaining_seconds: 11 };
const SPEED_EXPIRED = {
    ...SPEED_CLOSED_WITHOUT_WINNER,
    results: [{ buzzer_sub: buzzerSubOf("token-B"), correct: false, points_earned: 0, cumulative_score: 45 }, { buzzer_sub: buzzerSubOf("token-C"), correct: false, points_earned: 0, cumulative_score: 25 }],
    ranking: [{ rank: 1, participant_name: "Alice", cumulative_score: 45, total_time_ms: 21000 }, { rank: 2, participant_name: "Bob", cumulative_score: 25, total_time_ms: 12500 }]
};
const SPEED_EXPIRED_SUMMARY_MESSAGE = { type: "question_result_summary", winner: null, buzzers: [], ranking: SPEED_EXPIRED.ranking };
const ANSWER_RECEIVED_MESSAGE = { type: "answer_received" };
const ALL_ANSWERED_MESSAGE = { type: "all_answered" };
const INVALID_STATE_MESSAGE = { type: "error", code: "INVALID_STATE", message: "This action is not allowed in the current game state." };
const INTERNAL_ERROR_MESSAGE = { type: "error", code: "INTERNAL_ERROR", message: "The game is in error: its state could not be saved." };
const NO_MORE_QUESTIONS_MESSAGE = { type: "error", code: "NO_MORE_QUESTIONS", message: "There is no more question to play." };
const INVALID_SOUND_ID_MESSAGE = { type: "error", code: "INVALID_MESSAGE", message: "Missing or invalid field: sound_id." };
const INVALID_TARGETS_MESSAGE = { type: "error", code: "INVALID_MESSAGE", message: "Missing or invalid field: targets." };
const ANSWERS_PENDING_MESSAGE = { type: "error", code: "ANSWERS_PENDING", message: "Some players have not answered yet." };
const QUESTION_CORRECTED = { kind: "corrected" as const, game_id: GAME_ID, question_index: 2, participants_count: 3, correct_answer: "A" as const, results: [], ranking: [] };
const ALICE_RIGHT_ON_TOKEN_B = {
    participant_order: participantOrderOf(1), participant_name: "Alice", buzzer_sub: buzzerSubOf("token-B"), answer: "A" as const, time_ms: 3100, correct: true, points_earned: 10, cumulative_score: 45
};
const BOB_ON_A_BUZZER_GONE = { participant_order: participantOrderOf(2), participant_name: "Bob", buzzer_sub: buzzerSubOf("token-Z"), answer: "C" as const, time_ms: 5200, correct: false, points_earned: 0, cumulative_score: 25 };
const CHARLIE_WITHOUT_BUZZER = { participant_order: participantOrderOf(3), participant_name: "Charlie", buzzer_sub: null, answer: null, time_ms: 30000, correct: false, points_earned: 0, cumulative_score: 15 };
const RANKING = [
    { rank: 1, participant_name: "Alice", cumulative_score: 45, total_time_ms: 40000 },
    { rank: 2, participant_name: "Bob", cumulative_score: 25, total_time_ms: 45000 },
    { rank: 3, participant_name: "Charlie", cumulative_score: 15, total_time_ms: 50000 }
];

// A correction of the question whose correct answer is A, with the results and the ranking of the test.
function correctionOf(overrides: { correct_answer?: "A" | null, results: ParticipantOutcome[] }): ReturnType<GamePilot["correctQuestion"]> {
    return { ...QUESTION_CORRECTED, correct_answer: "A", ranking: RANKING, ...overrides };
}

const INTERMEDIATE_RANKING = [
    { rank: 1, participant_name: "Alice", participant_order: participantOrderOf(1), buzzer_username: "user of token-B", cumulative_score: 10, total_time_ms: 4000 },
    { rank: 2, participant_name: "Bob", participant_order: participantOrderOf(2), buzzer_username: null, cumulative_score: 0, total_time_ms: 20000 }
];
const MEDIA_BASE_URL = "https://192.168.1.10:3000";
const MOVED_MEDIA_BASE_URL = "https://192.168.1.42:3000";
const IMAGE_PATH = "/uploads/questions/019d6cdd-0000-7000-8000-000000000003-image.jpg";
const AUDIO_PATH = "/uploads/questions/019d6cdd-0000-7000-8000-000000000003-audio.wav";
const JINGLE_ID = "019d9a00-0000-7000-8000-000000000001";
const JINGLE_PATH = `/uploads/sounds/${JINGLE_ID}.wav`;
const SOUND_NOT_FOUND_MESSAGE = { type: "error", code: "SOUND_NOT_FOUND", message: "The requested sound was not found." };
const GAME_STATE_SYNC = expect.objectContaining({ type: "game_state_sync" }) as unknown;

function parseJson<T>(raw: string): T {
    return JSON.parse(raw) as T
}

// Resolves with the client and the first answer of the hub to its authentication message, rejects if the hub closes it first.
// The hub sends in one go what follows that answer (the state of the game, say): the pong, or the closing, which comes after it, says that all of it is
// received, so that what the client receives from then on is due to the test alone.
function connectAuthenticated(port: number, token: string, options?: WebSocket.ClientOptions): Promise<{ client: WebSocket, answer: unknown }> {
    return new Promise((resolve, reject) => {
        const client = new WebSocket(`wss://localhost:${port}/ws`, options);
        client.once('open', () => client.send(JSON.stringify({ type: "auth", token })));
        const refused = (code: number) => reject(new Error(`closed with code ${code} before any answer`));
        client.once('close', refused);
        client.once('message', (data) => {
            const received = () => resolve({ client, answer: parseJson(rawDataToString(data)) });
            client.off('close', refused);
            client.once('pong', received);
            client.once('close', received);
            client.ping();
        });
        client.once('error', reject);
    });
}

function deferred<T>(): { promise: Promise<T>, resolve: (value: T) => void } {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(done => { resolve = done; });
    return { promise, resolve };
}

// The type of every message the client receives from now on, whenever they come.
function collectTypes(client: WebSocket): string[] {
    const types: string[] = [];
    client.on('message', data => types.push(parseJson<{ type: string }>(rawDataToString(data)).type));
    return types;
}

// A client that authenticates and keeps every message it receives, whenever they come.
function authenticateLogging(port: number, token: string): { client: WebSocket, messages: { type: string, username?: string }[] } {
    const client = new WebSocket(`wss://localhost:${port}/ws`);
    const messages: { type: string, username?: string }[] = [];
    client.on('message', data => messages.push(parseJson<{ type: string, username?: string }>(rawDataToString(data))));
    client.once('open', () => client.send(JSON.stringify({ type: "auth", token })));
    return { client, messages };
}

// Resolves with the client of authenticateLogging once its auth_success is received.
async function authenticatedLogging(port: number, token: string): Promise<ReturnType<typeof authenticateLogging>> {
    const logging = authenticateLogging(port, token);
    await vi.waitFor(() => expect(logging.messages.some(message => message.type === "auth_success")).toBe(true));
    return logging;
}

// Closes the client, then resolves with every buzzer_disconnected the logging admin received up to the game_state_sync that follows the first one:
// the admin reads what the hub sends in order, so one sent for an earlier closing is already in the list.
async function disconnectionsToldOnceClosed(admin: ReturnType<typeof authenticateLogging>, client: WebSocket): Promise<{ type: string, username?: string }[]> {
    client.close();
    await vi.waitFor(() => expect(admin.messages.some(message => message.type === "buzzer_disconnected")).toBe(true));
    await requestGameState(admin.client);
    return admin.messages.filter(message => message.type === "buzzer_disconnected");
}

// Resolves with the close code and reason the hub gives to the authentication of the token, rejects if the hub answers it.
function connectRefused(port: number, token: string): Promise<{ code: number, reason: string }> {
    return new Promise((resolve, reject) => {
        const client = new WebSocket(`wss://localhost:${port}/ws`);
        client.once('open', () => client.send(JSON.stringify({ type: "auth", token })));
        client.once('message', () => reject(new Error("expected close, but received a message")));
        client.once('close', (code, reason) => resolve({ code, reason: reason.toString() }));
        client.once('error', reject);
    });
}

// Resolves with the close code and reason the client sees; rejects if the connection errors.
function closeOf(client: WebSocket): Promise<{ code: number, reason: string }> {
    return new Promise((resolve, reject) => {
        client.once('close', (code, reason) => resolve({ code, reason: reason.toString() }));
        client.once('error', reject);
    });
}

function closeAll(...clients: WebSocket[]): void {
    clients.forEach(client => client.close());
}

// Sends the raw text, then a request_game_state, and resolves with the types received up to the game_state_sync.
// The hub handles the messages of a socket in order: a lone game_state_sync proves nothing was sent back for the raw text.
function sendThenRequestGameState(client: WebSocket, raw: string): Promise<string[]> {
    return new Promise((resolve, reject) => {
        const received: string[] = [];
        client.on('message', (data) => {
            received.push(parseJson<{ type: string }>(rawDataToString(data)).type);
            if (received.at(-1) === "game_state_sync") resolve(received);
        });
        client.once('close', (code) => reject(new Error(`closed with code ${code} before the game_state_sync`)));
        client.send(raw);
        client.send(JSON.stringify({ type: "request_game_state" }));
    });
}

// What a client received up to its game_state_sync, or up to its closing by the hub when it comes first (the buzzer whose socket threw is closed, CA-49).
function receiveUntilStateOrClose(client: WebSocket): Promise<unknown[]> {
    return new Promise(resolve => {
        const received: unknown[] = [];
        client.on('message', (data) => {
            const message = parseJson<{ type: string }>(rawDataToString(data));
            if (message.type === "buzzer_connected" || message.type === "buzzer_disconnected") return;
            received.push(message);
            if (message.type === "game_state_sync") resolve(received);
        });
        client.once('close', () => resolve(received));
    });
}
// Resolves with the messages the client receives up to and including the first of the given type, the notices of the registry
// (buzzer_connected, buzzer_disconnected) skipped unless they are the type awaited; rejects if the connection closes first.
function receiveUntil(client: WebSocket, type: string): Promise<unknown[]> {
    return new Promise((resolve, reject) => {
        const received: unknown[] = [];
        client.on('message', (data) => {
            const message = parseJson<{ type: string }>(rawDataToString(data));
            const isNotice = message.type === "buzzer_connected" || message.type === "buzzer_disconnected";
            if (isNotice && message.type !== type) return;
            received.push(message);
            if (message.type === type) resolve(received);
        });
        client.once('close', (code) => reject(new Error(`closed with code ${code} before a ${type} message`)));
    });
}

// Resolves with the first message of the given type (others are skipped), rejects if the connection closes first.
// The client asks for the state of the game and waits for the answer.
function requestGameState(client: WebSocket): Promise<unknown> {
    const answer = waitForMessage(client, "game_state_sync");
    client.send(JSON.stringify({ type: "request_game_state" }));
    return answer;
}

async function waitForMessage(client: WebSocket, type: string): Promise<unknown> {
    return (await receiveUntil(client, type)).at(-1);
}
