import { sendInternalError } from "../common/send-internal-error";
import { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ID_MISMATCH, INVALID_UUID, NOT_FOUND, QUESTION_NOT_FOUND, QUIZ_ALREADY_EXISTS, QUIZ_IN_USE, VALIDATION_ERROR } from "../common/error-codes";
import { BodyField, findBodyRefusal, isJsonObject } from "../common/find-body-refusal";
import { ignoreRequestBody } from "../common/ignore-request-body";
import { NotFoundError } from "../common/not-found-error";
import { ErrorBody, sendErrorBody } from "../common/send-error-body";
import { UuidValidator } from "../common/uuid-validator.interface";
import { sendPage } from "../common/send-page";
import { rejectUnsupportedContentType } from "../common/reject-unsupported-content-type";
import { removeTextPlainParser } from "../common/remove-text-plain-parser";
import { CreateQuizInput } from "./create-quiz-input.interface";
import { InvalidUuidError } from "../common/invalid-uuid-error";
import { QuestionNotFoundError } from "./question-not-found-error";
import { QuizAlreadyExistsError } from "./quiz-already-exists-error";
import { QuizBeingPlayedError } from "./quiz-being-played-error";
import { QuizId, quizIdOf } from "./quiz-id";
import { QuizInUseError } from "./quiz-in-use-error";
import { QuizRouteConfiguration } from "./quiz-route-configuration.interface";
import { ValidationError } from "../common/validation-error";

export default async function quizRoute(app: FastifyInstance, options: QuizRouteConfiguration) {
    const { quizService, tokenValidator, tokenDecoder, middleware } = options;

    await middleware(app, { tokenValidator: tokenValidator, tokenDecoder: tokenDecoder });

    removeTextPlainParser(app);

    app.get('/api/v1/quizzes/:id', async (request, reply) => {
        answerToQuizId(request, reply, quizId => { reply.status(200).send(quizService.getQuizById(quizId)); });
    });

    app.register((instance) => {
        ignoreRequestBody(instance);
        instance.delete('/api/v1/quizzes/:id', async (request, reply) => {
            answerToQuizId(request, reply, quizId => {
                quizService.deleteQuiz(quizId);
                reply.status(204).send();
            });
        });
    });

    app.get('/api/v1/quizzes', async (request, reply) => {
        const name = readName((request.query as { name?: unknown }).name);
        sendPage(request.query as { page?: string, limit?: string }, reply, { getAll: (page, limit) => quizService.getAll(page, limit, name) }, sendError);
    });

    app.post('/api/v1/quizzes', { onRequest: rejectUnsupportedContentType }, async (request, reply) => {
        const refusal = findBodyRefusal(request.body, 'Quiz', BODY_FIELDS);
        if (refusal !== undefined) {
            sendErrorBody(reply, refusal);
            return;
        }

        try {
            const created = quizService.createQuiz(request.body as CreateQuizInput);
            reply.status(201).send(created);
        } catch (error) {
            sendError(error, reply);
        }
    });

    app.put('/api/v1/quizzes/:id', { onRequest: rejectUnsupportedContentType }, async (request, reply) => {
        const { id } = request.params as { id: string };
        const refusal = findUpdateRefusal(request.body, id, options.uuidValidator);
        if (refusal !== undefined) {
            sendErrorBody(reply, refusal);
            return;
        }

        const { name, question_ids } = request.body as CreateQuizInput;
        try {
            reply.status(200).send(quizService.updateQuiz(quizIdOf(id), { name, question_ids }));
        } catch (error) {
            sendError(error, reply);
        }
    });

    // Runs the answer once the id of the path is judged a UUID, as a QuizId; a malformed id is refused here, before the service is called.
    function answerToQuizId(request: FastifyRequest, reply: FastifyReply, answer: (quizId: QuizId) => void) {
        const { id } = request.params as { id: string };
        if (!options.uuidValidator.validate(id)) {
            sendErrorBody(reply, INVALID_UUID_REFUSAL);
            return;
        }
        try {
            answer(quizIdOf(id));
        } catch (error) {
            sendError(error, reply);
        }
    }

    function sendError(error: unknown, reply: FastifyReply) {
        if (error instanceof ValidationError) {
            sendErrorBody(reply, { status: 400, error: VALIDATION_ERROR, message: error.message });
        } else if (error instanceof InvalidUuidError) {
            sendErrorBody(reply, { status: 400, error: INVALID_UUID, message: INVALID_UUID_MESSAGE });
        } else if (error instanceof QuestionNotFoundError) {
            sendErrorBody(reply, { status: 404, error: QUESTION_NOT_FOUND, message: `Question not found: ${error.questionId}.` });
        } else if (error instanceof QuizAlreadyExistsError) {
            sendErrorBody(reply, { status: 409, error: QUIZ_ALREADY_EXISTS, message: 'A quiz with this name already exists.' });
        } else if (error instanceof QuizBeingPlayedError) {
            sendErrorBody(reply, { status: 409, error: QUIZ_IN_USE, message: 'Cannot update this quiz: it is referenced by an active game.' });
        } else if (error instanceof QuizInUseError) {
            sendErrorBody(reply, { status: 403, error: QUIZ_IN_USE, message: 'Cannot delete this quiz: it is referenced by an active game.' });
        } else if (error instanceof NotFoundError) {
            sendErrorBody(reply, { status: 404, error: NOT_FOUND, message: 'The requested quiz was not found.' });
        } else {
            reply.log.error(error);
            sendInternalError(reply);
        }
    }
}

const BODY_FIELDS: BodyField[] = [
    { name: 'name', expected: 'a string', accepts: value => typeof value === 'string' },
    { name: 'question_ids', expected: 'an array', accepts: Array.isArray }
];

const INVALID_UUID_MESSAGE = 'The provided ID is not a valid UUID.';

// A name that is absent, or given more than once, filters nothing.
function readName(name: unknown): string {
    return typeof name === 'string' ? name : '';
}

function refusalOf(status: number, error: string, message: string): ErrorBody {
    return { status, error, message };
}

const INVALID_UUID_REFUSAL = refusalOf(400, INVALID_UUID, INVALID_UUID_MESSAGE);

// The refusals of the PUT that the route judges, in the order of decision #179: the id of the path (rank 4), a body that is not an object (5), the id of the body (6), then the fields (7 to 9).
function findUpdateRefusal(body: unknown, id: string, uuidValidator: UuidValidator): ErrorBody | undefined {
    if (!uuidValidator.validate(id)) {
        return INVALID_UUID_REFUSAL;
    }
    return findBodyIdRefusal(body, id, uuidValidator) ?? findBodyRefusal(withoutId(body), 'Quiz', BODY_FIELDS);
}

// The id of the body is optional; when it is there (null included) it must be well formed, then the one of the path.
function findBodyIdRefusal(body: unknown, id: string, uuidValidator: UuidValidator): ErrorBody | undefined {
    if (!isJsonObject(body) || !('id' in body)) {
        return undefined;
    }
    if (typeof body.id !== 'string' || !uuidValidator.validate(body.id)) {
        return INVALID_UUID_REFUSAL;
    }
    return body.id === id ? undefined : refusalOf(400, ID_MISMATCH, 'The ID in the request body does not match the URL parameter.');
}

// The id is not one of the fields that the update judges.
function withoutId(body: unknown): unknown {
    return isJsonObject(body) ? Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'id')) : body;
}
