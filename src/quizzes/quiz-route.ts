import { FastifyInstance, FastifyReply } from "fastify";
import { INTERNAL_SERVER_ERROR, INVALID_BODY, INVALID_UUID, QUESTION_NOT_FOUND, QUIZ_ALREADY_EXISTS, VALIDATION_ERROR } from "../common/error-codes";
import { sendErrorBody } from "../common/send-error-body";
import { CreateQuizInput } from "./create-quiz-input.interface";
import { InvalidUuidError } from "./invalid-uuid-error";
import { QuestionNotFoundError } from "./question-not-found-error";
import { QuizAlreadyExistsError } from "./quiz-already-exists-error";
import { QuizRouteConfiguration } from "./quiz-route-configuration.interface";
import { ValidationError } from "./validation-error";

export default async function quizRoute(app: FastifyInstance, options: QuizRouteConfiguration) {
    const { quizService, tokenValidator, tokenDecoder, middleware } = options;

    await middleware(app, { tokenValidator: tokenValidator, tokenDecoder: tokenDecoder });

    app.post('/api/v1/quizzes', async (request, reply) => {
        if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
            sendErrorBody(reply, { status: 400, error: INVALID_BODY, message: 'Request body must be a JSON object.' });
            return;
        }

        const mistypedField = findMistypedField(request.body as Record<string, unknown>);
        if (mistypedField !== undefined) {
            sendErrorBody(reply, { status: 400, error: VALIDATION_ERROR, message: `Quiz ${mistypedField.field} must be ${mistypedField.expected}.` });
            return;
        }

        try {
            const created = quizService.createQuiz(request.body as CreateQuizInput);
            reply.status(201).send(created);
        } catch (error) {
            sendError(error, reply);
        }
    });

    function sendError(error: unknown, reply: FastifyReply) {
        if (error instanceof ValidationError) {
            sendErrorBody(reply, { status: 400, error: VALIDATION_ERROR, message: error.message });
        } else if (error instanceof InvalidUuidError) {
            sendErrorBody(reply, { status: 400, error: INVALID_UUID, message: 'The provided ID is not a valid UUID.' });
        } else if (error instanceof QuestionNotFoundError) {
            sendErrorBody(reply, { status: 404, error: QUESTION_NOT_FOUND, message: `Question not found: ${error.questionId}.` });
        } else if (error instanceof QuizAlreadyExistsError) {
            sendErrorBody(reply, { status: 409, error: QUIZ_ALREADY_EXISTS, message: 'A quiz with this name already exists.' });
        } else {
            reply.log.error(error);
            sendErrorBody(reply, { status: 500, error: INTERNAL_SERVER_ERROR, message: 'An unexpected error occurred. Please try again later.' });
        }
    }
}

// A field that is absent or null is not mistyped: it is missing.
function isPresent(value: unknown): boolean {
    return value !== undefined && value !== null;
}

function findMistypedField(body: Record<string, unknown>): { field: string, expected: string } | undefined {
    if (isPresent(body.name) && typeof body.name !== 'string') {
        return { field: 'name', expected: 'a string' };
    }
    if (isPresent(body.question_ids) && !Array.isArray(body.question_ids)) {
        return { field: 'question_ids', expected: 'an array' };
    }
    return undefined;
}
