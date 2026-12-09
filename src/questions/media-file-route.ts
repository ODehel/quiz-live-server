import { FastifyInstance } from "fastify";
import { QuestionRouteConfiguration } from "./question-route-configuration.interface";

export default function mediaFileRoute(app: FastifyInstance, options: Pick<QuestionRouteConfiguration, "mediaFiles">) {
    app.get('/uploads/questions/:filename', async (request, reply) => {
        const { filename } = request.params as { filename: string };
        reply.type('image/jpeg').send(await options.mediaFiles.read(filename));
    });
}
