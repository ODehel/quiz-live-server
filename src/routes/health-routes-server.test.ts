import { QuizServer } from "../quiz-server";
import { QuizServerConfiguration } from "../quiz-server-configuration.interface";
import { TokenRouteConfiguration } from "../authentication/token-route-configuration.interface";
import { ThemeRouteConfiguration } from "../themes/theme-route-configuration.interface";
import { WsRouteConfiguration } from "../websocket/ws-route-configuration.interface";
import { QuestionRouteConfiguration } from "../questions/question-route-configuration.interface";
import { QuizRouteConfiguration } from "../quizzes/quiz-route-configuration.interface";
import { GameRouteConfiguration } from "../games/game-route-configuration.interface";
import { TokenValidator } from "../authentication/token-validator.interface";
import { TokenDecoder } from "../authentication/token-decoder.interface";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// US-020: the health check on the whole hub, asked as a monitoring system would, without a token.
let now: string;
let uptimeSeconds: number;
let server: QuizServer;
let tokenValidator: TokenValidator;

function buildServer(): QuizServer {
    tokenValidator = { validateToken: vi.fn(() => false), inspectToken: vi.fn() };
    const tokenDecoder: TokenDecoder = { decode: vi.fn() };
    const protection = { tokenValidator, tokenDecoder, middleware: async () => { } };
    const configuration: QuizServerConfiguration = {
        clock: { now: () => new Date(now) }, uptime: { seconds: () => uptimeSeconds }, version: "2.3.4", network: { networkInterfaces: () => ({}) }, port: 0,
        rateLimitMiddleware: async () => { }
    };
    return new QuizServer(configuration, {} as TokenRouteConfiguration, protection as unknown as ThemeRouteConfiguration, {} as WsRouteConfiguration,
        protection as unknown as QuestionRouteConfiguration, protection as unknown as QuizRouteConfiguration, protection as unknown as GameRouteConfiguration);
}

beforeEach(async () => {
    now = "2026-11-28T10:00:00.123Z";
    uptimeSeconds = 42;
    vi.spyOn(console, "log").mockImplementation(() => { });
    server = buildServer();
    await server.start();
});

afterEach(async () => {
    vi.restoreAllMocks();
    await server.stop();
});

function getHealth() {
    return server.inject({ method: "GET", url: "/api/v1/health" });
}

describe("US-020/CA-5 - the timestamp is the one of the response", () => {
    it("is the instant of the clock, in ISO 8601 UTC with milliseconds", async () => {
        const response = await getHealth();
        expect(response.json().timestamp).toBe("2026-11-28T10:00:00.123Z");
    });
    it("follows the clock from one response to the next", async () => {
        await getHealth();
        now = "2026-11-28T10:00:05.007Z";
        expect((await getHealth()).json().timestamp).toBe("2026-11-28T10:00:05.007Z");
    });
});

describe("US-020/CA-3 - uptime_seconds is the uptime of the process rounded to the nearest integer", () => {
    it.each([
        [42, 42],
        [41.4, 41],
        [41.6, 42],
        [0.2, 0]
    ])("answers %s seconds of uptime as %s", async (uptime, expected) => {
        uptimeSeconds = uptime;
        expect((await getHealth()).json().uptime_seconds).toBe(expected);
    });
    it("follows the uptime from one response to the next", async () => {
        await getHealth();
        uptimeSeconds = 100;
        expect((await getHealth()).json().uptime_seconds).toBe(100);
    });
});

describe("US-020/CA-1, CA-2 and CA-4 - the answer without a token", () => {
    it("is 200 with status ok, the uptime, the version of the configuration and the timestamp, and nothing else", async () => {
        const response = await getHealth();
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ status: "ok", uptime_seconds: 42, version: "2.3.4", timestamp: "2026-11-28T10:00:00.123Z" });
    });
});

describe("US-020/CA-8 - a method other than GET is refused, without a token", () => {
    it.each(["POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const)("answers 405 METHOD_NOT_ALLOWED with Allow: GET to %s", async (method) => {
        const response = await server.inject({ method, url: "/api/v1/health" });
        expect(response.statusCode).toBe(405);
        expect(response.headers["allow"]).toBe("GET");
        expect(response.json()).toEqual({ status: 405, error: "METHOD_NOT_ALLOWED", message: `HTTP method ${method} is not allowed on this resource.` });
    });
    it("answers 405 with Allow: GET to HEAD, which is not supported", async () => {
        const response = await server.inject({ method: "HEAD", url: "/api/v1/health" });
        expect(response.statusCode).toBe(405);
        expect(response.headers["allow"]).toBe("GET");
    });
    it("answers 405 whatever the token sent, without asking the token validator", async () => {
        const response = await server.inject({ method: "DELETE", url: "/api/v1/health", headers: { authorization: "Bearer anything" } });
        expect(response.statusCode).toBe(405);
        expect(tokenValidator.validateToken).not.toHaveBeenCalled();
    });
});
