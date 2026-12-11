import Database from "better-sqlite3";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LightMyRequestResponse } from "fastify";
import { afterEach, beforeEach, expect, Mock, vi } from "vitest";
import { Clock } from "../common/clock.interface";
import { MediaStorage } from "../common/media-storage.interface";
import { DiskMediaStorage } from "../infrastructure/disk-media-storage";
import { QuizServer } from "../quiz-server";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "../websocket/connection-registry";
import { buildHub, HubParts } from "./assembled-hub";
import { startOnFreePort } from "./hub-on-free-port";
import { multipartRequest, MultipartPart } from "./multipart-payload";

type UploadRoutes = Pick<HubParts, "maxRequestsPerMinute" | "questionRoute" | "soundRoute">;

// The routes of the uploads on the whole hub, asked over HTTP only: an admin and a player, no buzzer connected, the services of the routes given.
async function startUploadHub(parts: { database: Database.Database, clock: Clock } & UploadRoutes): Promise<QuizServer> {
    const { server } = await startOnFreePort(port => buildHub({
        ...parts, port, registry: new ConnectionRegistry(parts.clock), scheduler: { schedule: () => ({ cancel: () => { } }) }, uuids: { generate: () => "019d9a00-0000-7000-8000-0000000000ff" },
        roles: { admin: UserRole.ADMIN, player: UserRole.PLAYER }, participantResolver: { resolve: () => Promise.reject(new Error("no ws")) }, buzzerUsernames: { usernameOf: sub => Promise.resolve(sub) }
    }));
    return server;
}

// What a test of the uploads works on: a database in memory, a real directory of the uploads and its storage, a logger of the media,
// and the hub once started. Each test has its own; the hub is stopped and the directory removed after it.
export interface UploadFixture {
    database: Database.Database;
    uploads: string;
    storage: MediaStorage;
    logger: { info: Mock, warn: Mock };
    server: QuizServer;
    start(clock: Clock, routes: UploadRoutes): Promise<void>;
}

export function useUploadFixture(): UploadFixture {
    const fixture = {
        async start(clock: Clock, routes: UploadRoutes) {
            fixture.server = await startUploadHub({ database: fixture.database, clock, ...routes });
        }
    } as UploadFixture;
    beforeEach(() => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        fixture.database = new Database(":memory:");
        fixture.uploads = mkdtempSync(join(tmpdir(), "quiz-uploads-hub-"));
        fixture.storage = new DiskMediaStorage(fixture.uploads);
        fixture.logger = { info: vi.fn(), warn: vi.fn() };
    });
    afterEach(async () => {
        await fixture.server.stop();
        fixture.database.close();
        rmSync(fixture.uploads, { recursive: true, force: true });
        vi.restoreAllMocks();
    });
    return fixture;
}

// A null token is a request without token.
export const as = (token: string | null) => token === null ? {} : { authorization: `Bearer ${token}` };

export async function uploadTo(server: QuizServer, url: string, parts: MultipartPart[], token: string | null): Promise<LightMyRequestResponse> {
    const { headers, payload } = await multipartRequest(parts);
    return server.inject({ method: "POST", url, headers: { ...as(token), ...headers }, payload });
}

// The Blob of the platform lowers the type of a part: the type is put back in capitals in the body, as a client may send it.
export async function uploadInCapitalsTo(server: QuizServer, url: string, parts: MultipartPart[], contentType: string): Promise<LightMyRequestResponse> {
    const { headers, payload } = await multipartRequest(parts);
    const announced = payload.toString("latin1").replace(`Content-Type: ${contentType}`, `Content-Type: ${contentType.toUpperCase()}`);
    return server.inject({ method: "POST", url, headers: { ...as("admin"), ...headers }, payload: Buffer.from(announced, "latin1") });
}

export const filesIn = (directory: string) => readdirSync(directory).sort();

// The bytes of a WAV of the size given: RIFF, four bytes of size, WAVE, then the filling.
export const wavOf = (size: number, fill = 2) => Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WAVE"), Buffer.alloc(size - 12, fill)]);

export const standardError = (status: number, error: string, message: string) => ({ status, error, message });
const UNAUTHORIZED = standardError(401, "UNAUTHORIZED", "Authentication token is missing or invalid.");
const FORBIDDEN = standardError(403, "FORBIDDEN", "You do not have permission to perform this action.");
export const RATE_LIMITED = standardError(429, "RATE_LIMIT_EXCEEDED", "Too many requests. Please retry in 60 seconds.");
export const INTERNAL_ERROR = standardError(500, "INTERNAL_SERVER_ERROR", "An unexpected error occurred. Please try again later.");
export const UNSUPPORTED_MEDIA_TYPE = { code: "FST_ERR_CTP_INVALID_MEDIA_TYPE", error: "Unsupported Media Type", message: "Unsupported Media Type", statusCode: 415 };
const methodNotAllowed = (method: string) => standardError(405, "METHOD_NOT_ALLOWED", `HTTP method ${method} is not allowed on this resource.`);

// A request without token, then with a token that the hub does not know: both are answered 401 UNAUTHORIZED.
export async function expectUnauthorized(send: (token: string | null) => Promise<LightMyRequestResponse>): Promise<void> {
    for (const token of [null, "unknown"]) {
        const response = await send(token);
        expect(response.statusCode).toBe(401);
        expect(response.json()).toEqual(UNAUTHORIZED);
    }
}

export function expectForbidden(response: LightMyRequestResponse): void {
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual(FORBIDDEN);
}

// A JSON body is refused for its type after the token and the role (decision #198): 401, then 403, then the native 415.
export async function expectTokenAndRoleBefore415(server: QuizServer, url: string): Promise<void> {
    const post = (token: string | null) => server.inject({ method: "POST", url, headers: { ...as(token), "content-type": "application/json" }, payload: "{}" });

    expect((await post(null)).statusCode).toBe(401);
    expect((await post("player")).statusCode).toBe(403);
    expect((await post("admin")).statusCode).toBe(415);
}

// A method that a route does not support: 401 without token, then 405 METHOD_NOT_ALLOWED with the methods it supports.
export async function expectMethodNotAllowed(server: QuizServer, method: string, url: string, allow: string): Promise<void> {
    expect((await server.inject({ method: method as "GET", url })).statusCode).toBe(401);

    const response = await server.inject({ method: method as "GET", url, headers: as("admin") });

    expect(response.statusCode).toBe(405);
    expect(response.headers.allow).toBe(allow);
    expect(response.json()).toEqual(methodNotAllowed(method));
}
