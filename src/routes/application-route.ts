import { extname } from "node:path";
import { FastifyInstance, FastifyReply } from "fastify";
import { ApplicationFiles } from "../common/application-files.interface";

export const APPLICATION_PAGE = "/index.html";

const CONTENT_TYPES = new Map([
    [".html", "text/html; charset=utf-8"],
    [".js", "text/javascript; charset=utf-8"],
    [".css", "text/css; charset=utf-8"],
    [".ico", "image/x-icon"]
]);

// What the hub answers itself: an unknown URL under one of these is an error of a client, never a page of the application.
const PATHS_OF_THE_HUB = new Set(["api", "uploads", "ws"]);

// The files of the application, without a token: the browser asks for them before anyone signs in (US-025/CA-3). Each has its own route, so that no other URL can reach a file.
export default function applicationRoute(app: FastifyInstance, options: { files: ApplicationFiles }) {
    for (const [path, content] of options.files) {
        app.get(path, (_request, reply) => sendApplicationFile(reply, path, content));
    }
}

// The addresses of the application (`/pilot/play`) exist only in the browser: opened or reloaded there, each is answered by the page, which then shows it (US-025/CA-4).
// A name with an extension is the one of a file, which is missing (CA-5).
export function isApplicationAddress(method: string, path: string): boolean {
    return method === "GET" && !PATHS_OF_THE_HUB.has(path.split("/")[1]!) && extname(path) === "";
}

export function sendApplicationPage(reply: FastifyReply, page: Buffer): FastifyReply {
    return sendApplicationFile(reply, APPLICATION_PAGE, page);
}

// A file of another type than the ones above is sent by Fastify as `application/octet-stream`. `no-cache`: a hub that was updated is never read through an old page kept by the browser.
function sendApplicationFile(reply: FastifyReply, path: string, content: Buffer): FastifyReply {
    return reply.header("Content-Type", CONTENT_TYPES.get(extname(path))).header("Cache-Control", "no-cache").send(content);
}
