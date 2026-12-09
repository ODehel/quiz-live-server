import { FastifyInstance } from "fastify";
import { extname } from "node:path";
import { MEDIA_FORMATS } from "./media-format";
import { QuestionRouteConfiguration } from "./question-route-configuration.interface";

// The type of a file of the media is the one of its format, read from its extension (decision #199).
function contentTypeOf(filename: string): string | undefined {
    return Object.values(MEDIA_FORMATS).find(format => `.${format.extension}` === extname(filename))?.mimeType;
}

export default function mediaFileRoute(app: FastifyInstance, options: Pick<QuestionRouteConfiguration, "mediaFiles">) {
    app.get('/uploads/questions/:filename', async (request, reply) => {
        const { filename } = request.params as { filename: string };
        reply.type(contentTypeOf(filename) ?? '').send(await options.mediaFiles.read(filename));
    });
}
