import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { QuizServer } from "../quiz-server";
import { QuizServerConfiguration } from "../quiz-server-configuration.interface";
import { TokenRouteConfiguration } from "../authentication/token-route-configuration.interface";
import { ThemeRouteConfiguration } from "../themes/theme-route-configuration.interface";
import { WsRouteConfiguration } from "../websocket/ws-route-configuration.interface";
import { QuestionRouteConfiguration } from "../questions/question-route-configuration.interface";
import { QuizRouteConfiguration } from "../quizzes/quiz-route-configuration.interface";
import { GameRouteConfiguration } from "./game-route-configuration.interface";
import { TokenValidator } from "../authentication/token-validator.interface";
import { TokenDecoder } from "../authentication/token-decoder.interface";
import authenticationMiddleware from "../authentication/authentication-middleware";
import rateLimitMiddleware from "../infrastructure/rate-limit-middleware";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { UserRole } from "../users/user-role";
import { SqliteQuizRepository } from "../quizzes/sqlite-quiz-repository";
import { SqliteGameRepository } from "./sqlite-game-repository";
import { QuizRepositoryExistenceChecker } from "./quiz-repository-existence-checker";
import { DefaultGameService } from "./default-game-service";

// The game routes on the whole hub (real service, real repositories on an in-memory database), asked as an administrator would.
const QUIZ_ID = "019d6cdd-30db-7437-ac57-5826c0695222";
const GAME_ID = "019d9a00-0000-7000-8000-000000000001";
const ADMIN = { authorization: "Bearer admin", "content-type": "application/json" };

let database: Database.Database;
let now: string;
let server: QuizServer;
let tokenValidator: TokenValidator;
let tokenDecoder: TokenDecoder;

function buildServer(maxRequestsPerMinute: number): QuizServer {
    const protection = { tokenValidator, tokenDecoder, middleware: authenticationMiddleware };
    const gameRouteConfiguration: GameRouteConfiguration = {
        ...protection,
        gameService: new DefaultGameService({ now: () => new Date(now) }, { generate: () => GAME_ID }, new SqliteGameRepository(database),
            new QuizRepositoryExistenceChecker(new SqliteQuizRepository(database)), new UuidFormatValidator())
    };
    const configuration: QuizServerConfiguration = {
        clock: { now: () => new Date() }, network: { networkInterfaces: () => ({}) }, port: 0,
        rateLimitMiddleware: async (app) => { await rateLimitMiddleware(app, { maxRequestsPerMinute }) }
    };
    return new QuizServer(configuration, {} as TokenRouteConfiguration, protection as unknown as ThemeRouteConfiguration, {} as WsRouteConfiguration,
        protection as unknown as QuestionRouteConfiguration, protection as unknown as QuizRouteConfiguration, gameRouteConfiguration);
}

beforeEach(async () => {
    now = "2026-11-28T10:00:00Z";
    vi.spyOn(console, "log").mockImplementation(() => { });
    database = new Database(":memory:");
    new SqliteQuizRepository(database);
    database.prepare("INSERT INTO T_QUIZ_QUZ (QUZ_ID, QUZ_NAME, QUZ_CREATED_AT) VALUES (?, ?, ?)").run(QUIZ_ID, "Culture générale", "2026-11-28T08:00:00.000Z");
    tokenValidator = { validateToken: vi.fn((token: string) => token !== "invalid"), inspectToken: vi.fn() };
    tokenDecoder = { decode: vi.fn((token: string) => ({ role: token === "admin" ? UserRole.ADMIN : UserRole.PLAYER })) };
    server = buildServer(1000);
    await server.start();
});

afterEach(async () => {
    await server.stop();
    database.close();
    vi.restoreAllMocks();
});

function createGame(participants: unknown, quizId: unknown = QUIZ_ID) {
    return server.inject({ method: "POST", url: "/api/v1/games", headers: ADMIN, payload: JSON.stringify({ quiz_id: quizId, participants }) });
}

describe("US-010/CA-1, CA-2, CA-4 and CA-10 - A game is created for a quiz and its participants on the assembled server", () => {
    it("answers 201 with the PENDING game, then keeps the participants in the order of the request", async () => {
        const response = await createGame(["Zoé", "Alice", "Bob"]);

        expect(response.statusCode).toBe(201);
        expect(response.json()).toEqual({
            id: GAME_ID, quiz_id: QUIZ_ID, status: "PENDING", created_at: "2026-11-28T10:00:00.000Z", last_updated_at: null,
            participants: [{ order: 1, name: "Zoé" }, { order: 2, name: "Alice" }, { order: 3, name: "Bob" }]
        });
        expect(database.prepare("SELECT GPA_NAME FROM T_GAME_PARTICIPANT_GPA WHERE GPA_GAME_ID = ? ORDER BY GPA_ORDER").pluck().all(GAME_ID)).toEqual(["Zoé", "Alice", "Bob"]);
    });
});
