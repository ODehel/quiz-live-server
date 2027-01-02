import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApplicationFiles } from "../common/application-files.interface";
import { QuizServer } from "../quiz-server";
import { routesProtectedBy } from "../test-support/routes-protected-by";
import { rateLimitedTo, serverConfiguration } from "../test-support/server-configuration";

// US-025 on the whole hub, asked as a browser would before anyone is signed in: without a token.
const PAGE = "<!doctype html><title>Buzz'O'Live</title>";
const FILES: ApplicationFiles = new Map([
    ["/index.html", PAGE], ["/main-ABC.js", "start()"], ["/styles-ABC.css", "body{}"], ["/favicon.ico", "icon"], ["/media/star.svg", "star"]
].map(([path, content]) => [path!, Buffer.from(content!)]));

let server: QuizServer;

async function startServer(application: ApplicationFiles): Promise<void> {
    const tokens = { tokenValidator: { validateToken: () => false, inspectToken: vi.fn() }, tokenDecoder: { decode: vi.fn() } };
    server = new QuizServer({ ...routesProtectedBy({ ...tokens, middleware: async () => { } }), application, server: serverConfiguration({ rateLimitMiddleware: rateLimitedTo(1) }) });
    await server.start();
}

beforeEach(() => { vi.spyOn(console, "log").mockImplementation(() => { }); });
afterEach(async () => {
    vi.restoreAllMocks();
    await server.stop();
});

const get = (url: string) => server.inject({ method: "GET", url });

describe("The files of the application", () => {
    beforeEach(() => startServer(FILES));

    it.each([
        ["/index.html", "text/html; charset=utf-8", PAGE],
        ["/main-ABC.js", "text/javascript; charset=utf-8", "start()"],
        ["/styles-ABC.css", "text/css; charset=utf-8", "body{}"],
        ["/favicon.ico", "image/x-icon", "icon"],
        ["/media/star.svg", "application/octet-stream", "star"]
    ])("US-025/CA-3 serves %s as %s, to be asked again at each opening", async (url, type, content) => {
        const response = await get(url);

        expect(response.statusCode).toBe(200);
        expect(response.headers).toMatchObject({ "content-type": type, "cache-control": "no-cache" });
        expect(response.body).toBe(content);
    });
    it("US-025/CA-6 serves them out of the count of the requests to the API", async () => {
        const statuses = [await get("/main-ABC.js"), await get("/main-ABC.js"), await get("/api/v1/unknown"), await get("/api/v1/unknown")].map(response => response.statusCode);

        expect(statuses).toEqual([200, 200, 404, 429]);
    });
});

describe("The addresses of the application", () => {
    const NOT_FOUND = { status: 404, error: "NOT_FOUND", message: "The requested resource was not found." };

    it.each(["/", "/login", "/pilot/play", "/content/questions/0190a1b2?page=2", "/apiary", "/?from=v1.2"])("US-025/CA-4 open its page at %s, without a token", async url => {
        await startServer(FILES);

        const response = await get(url);

        expect(response.statusCode).toBe(200);
        expect(response.headers).toMatchObject({ "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" });
        expect(response.body).toBe(PAGE);
    });
    it.each([
        ["GET", "/api/v1/unknown"], ["GET", "/api"], ["GET", "/uploads/unknown"], ["GET", "/ws/unknown"], ["GET", "/main-OLD.js"], ["GET", "/media/old.svg?v=2"], ["POST", "/login"], ["HEAD", "/login"]
    ] as const)("US-025/CA-5 leave %s %s not found", async (method, url) => {
        await startServer(FILES);

        const response = await server.inject({ method, url });

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual(NOT_FOUND);
    });
    it.each(["/", "/pilot/play", "/index.html"])("US-025/CA-1 are not found at %s on a hub without an application", async url => {
        await startServer(new Map());

        const response = await get(url);

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual(NOT_FOUND);
    });
});
