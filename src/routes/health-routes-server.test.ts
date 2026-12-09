import { QuizServer } from "../quiz-server";
import { QuizServerConfiguration } from "../quiz-server-configuration.interface";
import { TokenValidator } from "../authentication/token-validator.interface";
import { TokenDecoder } from "../authentication/token-decoder.interface";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The seven route configurations that QuizServer takes after its own: the health check needs none of them, the handler of the unknown routes reads the token validator of the second.
type RouteConfigurations = ConstructorParameters<typeof QuizServer> extends [unknown, ...infer Rest] ? Rest : never;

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
    return new QuizServer(configuration, ...([{}, protection, {}, protection, protection, protection, protection] as unknown as RouteConfigurations));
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
        expect(response.json<{ timestamp: string }>().timestamp).toBe("2026-11-28T10:00:00.123Z");
    });
    it("follows the clock from one response to the next", async () => {
        await getHealth();
        now = "2026-11-28T10:00:05.007Z";
        expect((await getHealth()).json<{ timestamp: string }>().timestamp).toBe("2026-11-28T10:00:05.007Z");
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
        expect((await getHealth()).json<{ uptime_seconds: number }>().uptime_seconds).toBe(expected);
    });
    it("follows the uptime from one response to the next", async () => {
        await getHealth();
        uptimeSeconds = 100;
        expect((await getHealth()).json<{ uptime_seconds: number }>().uptime_seconds).toBe(100);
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
        expect({ status: response.statusCode, allow: response.headers["allow"], body: response.json<unknown>() }).toEqual({
            status: 405, allow: "GET", body: { status: 405, error: "METHOD_NOT_ALLOWED", message: `HTTP method ${method} is not allowed on this resource.` }
        });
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

// What Fastify does with the body and the Content-Type of a GET, probed on this hub: nothing, whatever they hold (CA-6, CA-7).
const IGNORED_CONTENT_TYPES = [
    ["application/json with a valid body", "application/json", JSON.stringify({ foo: "bar" })],
    ["application/json with an invalid body", "application/json", "{bad"],
    ["application/json with an empty body", "application/json", ""],
    ["application/json with a charset the body is not written in", "application/json; charset=latin1", "{bad"],
    ["text/plain", "text/plain", "hello"],
    ["application/xml", "application/xml", "<a/>"],
    ["application/x-www-form-urlencoded", "application/x-www-form-urlencoded", "a=b"],
    ["multipart/form-data without a boundary", "multipart/form-data", "a=b"],
    ["an unknown media type", "foo/bar", "zz"],
    ["a value that is no media type", "not a type", "zz"]
] as const;

describe("US-020/CA-6 and CA-7 - the body and the Content-Type of the request are ignored", () => {
    it.each(IGNORED_CONTENT_TYPES)("answers 200 to a GET with %s", async (_case, contentType, payload) => {
        const response = await server.inject({ method: "GET", url: "/api/v1/health", headers: { "content-type": contentType }, payload: payload || undefined });
        expect(response.statusCode).toBe(200);
        expect(response.json<{ status: string }>().status).toBe("ok");
    });
    it("answers 200 to a GET with a body and no Content-Type", async () => {
        const response = await server.inject({ method: "GET", url: "/api/v1/health", payload: "zz" });
        expect(response.statusCode).toBe(200);
    });
    it.each(IGNORED_CONTENT_TYPES)("answers 405, not a refusal of the body, to a POST with %s", async (_case, contentType, payload) => {
        const response = await server.inject({ method: "POST", url: "/api/v1/health", headers: { "content-type": contentType }, payload: payload || undefined });
        expect(response.statusCode).toBe(405);
        expect(response.headers["allow"]).toBe("GET");
    });
});

// Not said by the CDC, reported as it is (US-020, constats reportés): the URL of the resource is matched as Fastify matches it.
describe("US-020 - the URL of the health check", () => {
    it("ignores a query string", async () => {
        const response = await server.inject({ method: "GET", url: "/api/v1/health?foo=bar" });
        expect(response.statusCode).toBe(200);
    });
    it.each([
        ["with a final slash", "/api/v1/health/"],
        ["with another case", "/api/v1/Health"]
    ])("answers the standard 404 to a GET %s, and to a POST", async (_case, url) => {
        const get = await server.inject({ method: "GET", url });
        const post = await server.inject({ method: "POST", url });
        expect([get.statusCode, post.statusCode]).toEqual([404, 404]);
        expect(get.json<unknown>()).toEqual({ status: 404, error: "NOT_FOUND", message: "The requested resource was not found." });
        expect(post.headers["allow"]).toBeUndefined();
    });
});

describe("US-020/CA-3 - an uptime halfway between two integers", () => {
    it.each([[0.5, 1], [41.5, 42]])("rounds %s seconds up to %s", async (uptime, expected) => {
        uptimeSeconds = uptime;
        expect((await getHealth()).json<{ uptime_seconds: number }>().uptime_seconds).toBe(expected);
    });
});
