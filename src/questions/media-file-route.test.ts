import Fastify, { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readerAuthenticationMiddleware } from "../authentication/authentication-middleware";
import { MediaFiles } from "../common/media-files.interface";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { refusingAfterAnAwait } from "../test-support/refusing-after-an-await";
import mediaFileRoute from "./media-file-route";

// US-016/CA-35 and CA-37 at the route: a valid token whose role cannot be read, which the assembled hub of the tests never decodes.
const IMAGE_FILE = "019d6c17-1c08-7161-9358-fe4a116fa388-image.jpg";
const FORBIDDEN = { status: 403, error: "FORBIDDEN", message: "You do not have permission to perform this action." };

let app: FastifyInstance;
let mediaFiles: MediaFiles;

beforeEach(() => {
    mediaFiles = { read: vi.fn().mockResolvedValue(Buffer.from([0xff, 0xd8, 0xff])) };
    app = Fastify();
    app.register(mediaFileRoute, {
        mediaFiles, uuidValidator: new UuidFormatValidator(),
        tokenValidator: { validateToken: () => true, inspectToken: vi.fn() }, tokenDecoder: { decode: () => undefined }, readerMiddleware: readerAuthenticationMiddleware
    });
});

afterEach(async () => {
    await app.close();
});

describe("US-016/CA-35 and CA-37 - A valid token whose role cannot be read is refused, before the name is judged", () => {
    it.each([
        ["CA-35", "a name of the pattern", IMAGE_FILE],
        ["CA-37", "a name out of the pattern, which is refused with 403 and not with 404", "kept.jpg"]
    ])("%s: answers 403 FORBIDDEN to %s, and reads no file", async (_ca, _case, filename) => {
        const response = await app.inject({ method: "GET", url: `/uploads/questions/${filename}`, headers: { authorization: "Bearer a-token" } });

        expect(response.statusCode).toBe(403);
        expect(response.json()).toEqual(FORBIDDEN);
        expect(mediaFiles.read).not.toHaveBeenCalled();
    });
});

describe("The files are protected by the reader middleware of the configuration, the one that the composition injects", () => {
    it("serves the file to a token whose role cannot be read when the middleware given lets every request in", async () => {
        await app.close();
        const readerMiddleware = vi.fn();
        app = Fastify();
        app.register(mediaFileRoute, { mediaFiles, uuidValidator: new UuidFormatValidator(), tokenValidator: { validateToken: () => true, inspectToken: vi.fn() }, tokenDecoder: { decode: () => undefined }, readerMiddleware });

        const response = await app.inject({ method: "GET", url: `/uploads/questions/${IMAGE_FILE}`, headers: { authorization: "Bearer a-token" } });

        expect([response.statusCode, response.rawPayload]).toEqual([200, Buffer.from([0xff, 0xd8, 0xff])]);
        expect(readerMiddleware).toHaveBeenCalledOnce();
    });

    it("awaits a reader middleware that registers its hook after an await: the file is refused, and never read", async () => {
        await app.close();
        app = Fastify();
        app.register(mediaFileRoute, { mediaFiles, uuidValidator: new UuidFormatValidator(), tokenValidator: { validateToken: () => true, inspectToken: vi.fn() }, tokenDecoder: { decode: () => undefined }, readerMiddleware: refusingAfterAnAwait });

        const response = await app.inject({ method: "GET", url: `/uploads/questions/${IMAGE_FILE}`, headers: { authorization: "Bearer a-token" } });

        expect(response.statusCode).toBe(401);
        expect(mediaFiles.read).not.toHaveBeenCalled();
    });
});
