import { extname } from "node:path";
import { FastifyInstance, FastifyReply } from "fastify";
import { ApplicationFiles } from "../common/application-files.interface";

const CONTENT_TYPES = new Map([
    [".html", "text/html; charset=utf-8"],
    [".js", "text/javascript; charset=utf-8"],
    [".css", "text/css; charset=utf-8"],
    [".ico", "image/x-icon"]
]);

// The files of the application, without a token: the browser asks for them before anyone signs in (US-025/CA-3). Each has its own route, so that no other URL can reach a file.
export default async function applicationRoute(app: FastifyInstance, options: { files: ApplicationFiles }) {
    for (const [path, content] of options.files) {
        app.get(path, (_request, reply) => sendApplicationFile(reply, path, content));
    }
}

// `no-cache`: a hub that was updated is never read through an old page kept by the browser.
function sendApplicationFile(reply: FastifyReply, path: string, content: Buffer): FastifyReply {
    return reply.type(CONTENT_TYPES.get(extname(path)) ?? "application/octet-stream").header("Cache-Control", "no-cache").send(content);
}
