import Fastify, { FastifyInstance } from "fastify";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readerAuthenticationMiddleware } from "../authentication/authentication-middleware";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { refusingAfterAnAwait } from "../test-support/refusing-after-an-await";
import soundFileRoute from "./sound-file-route";

// US-017/CA-42 at the route: a valid token whose role cannot be read, which the assembled hub of the tests never decodes.
let app: FastifyInstance;
const soundFiles = { read: vi.fn() };

beforeEach(() => {
    soundFiles.read = vi.fn().mockResolvedValue(Buffer.from("RIFF"));
    app = Fastify();
    app.register(soundFileRoute, { soundFiles, uuidValidator: new UuidFormatValidator(), tokenValidator: { validateToken: () => true, inspectToken: vi.fn() }, tokenDecoder: { decode: () => undefined }, readerMiddleware: readerAuthenticationMiddleware });
});

afterEach(() => app.close());

it.each(["019d9a00-0000-7000-8000-000000000001.wav", "kept.wav"])("US-017/CA-42 answers 403 FORBIDDEN, before the name is judged, to a valid token whose role cannot be read, for %s, and reads no file", async (filename) => {
    const response = await app.inject({ method: "GET", url: `/uploads/sounds/${filename}`, headers: { authorization: "Bearer a-token" } });

    expect([response.statusCode, response.json()]).toEqual([403, { status: 403, error: "FORBIDDEN", message: "You do not have permission to perform this action." }]);
    expect(soundFiles.read).not.toHaveBeenCalled();
});

it("serves a jingle behind the reader middleware of the configuration, the one that the composition injects: one that lets every request in serves it to a token whose role cannot be read", async () => {
    await app.close();
    const readerMiddleware = vi.fn();
    app = Fastify();
    app.register(soundFileRoute, { soundFiles, readerMiddleware, uuidValidator: new UuidFormatValidator(), tokenValidator: { validateToken: () => true, inspectToken: vi.fn() }, tokenDecoder: { decode: () => undefined } });

    const response = await app.inject({ method: "GET", url: "/uploads/sounds/019d9a00-0000-7000-8000-000000000001.wav", headers: { authorization: "Bearer a-token" } });

    expect(response.statusCode).toBe(200);
    expect(response.body).toBe("RIFF");
    expect(readerMiddleware).toHaveBeenCalledOnce();
});

it("awaits a reader middleware that registers its hook after an await: the jingle is refused, and never read", async () => {
    await app.close();
    app = Fastify();
    app.register(soundFileRoute, { soundFiles, readerMiddleware: refusingAfterAnAwait, uuidValidator: new UuidFormatValidator(), tokenValidator: { validateToken: () => true, inspectToken: vi.fn() }, tokenDecoder: { decode: () => undefined } });

    const response = await app.inject({ method: "GET", url: "/uploads/sounds/019d9a00-0000-7000-8000-000000000001.wav", headers: { authorization: "Bearer a-token" } });

    expect(response.statusCode).toBe(401);
    expect(soundFiles.read).not.toHaveBeenCalled();
});
