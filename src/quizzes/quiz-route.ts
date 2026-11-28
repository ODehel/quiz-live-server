import { FastifyInstance } from "fastify";
import { CreateQuizInput } from "./create-quiz-input.interface";
import { QuizRouteConfiguration } from "./quiz-route-configuration.interface";

export default async function quizRoute(app: FastifyInstance, options: QuizRouteConfiguration) {
    const { quizService, tokenValidator, tokenDecoder, middleware } = options;

    await middleware(app, { tokenValidator: tokenValidator, tokenDecoder: tokenDecoder });

    app.post('/api/v1/quizzes', async (request, reply) => {
        const created = quizService.createQuiz(request.body as CreateQuizInput);
        reply.status(201).send(created);
    });
}
