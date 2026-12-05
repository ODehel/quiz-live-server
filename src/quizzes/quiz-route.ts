import { FastifyInstance, FastifyReply } from "fastify";
import { ID_MISMATCH, INTERNAL_SERVER_ERROR, INVALID_BODY, INVALID_UUID, NOT_FOUND, QUESTION_NOT_FOUND, QUIZ_ALREADY_EXISTS, UNKNOWN_FIELDS, VALIDATION_ERROR } from "../common/error-codes";
import { BodyField, findBodyRefusal, isJsonObject } from "../common/find-body-refusal";
import { NotFoundError } from "../common/not-found-error";
import { ErrorBody, sendErrorBody } from "../common/send-error-body";
import { UuidValidator } from "../common/uuid-validator.interface";
import { sendPage } from "../common/send-page";
import { rejectUnsupportedContentType } from "../common/reject-unsupported-content-type";
import { CreateQuizInput } from "./create-quiz-input.interface";
import { InvalidUuidError } from "./invalid-uuid-error";
import { QuestionNotFoundError } from "./question-not-found-error";
import { QuizAlreadyExistsError } from "./quiz-already-exists-error";
import { QuizRouteConfiguration } from "./quiz-route-configuration.interface";
import { ValidationError } from "./validation-error";

export default async function quizRoute(app: FastifyInstance, options: QuizRouteConfiguration) {
    const { quizService, uuidValidator, tokenValidator, tokenDecoder, middleware } = options;

    await middleware(app, { tokenValidator: tokenValidator, tokenDecoder: tokenDecoder });

    app.removeContentTypeParser('text/plain');

    app.get('/api/v1/quizzes/:id', async (request, reply) => {
        const { id } = request.params as { id: string };
        try {
            reply.status(200).send(quizService.getQuizById(id));
        } catch (error) {
            sendError(error, reply);
        }
    });

    app.get('/api/v1/quizzes', async (request, reply) => {
        const name = readName((request.query as { name?: unknown }).name);
        sendPage(request.query as { page?: string, limit?: string }, reply, { getAll: (page, limit) => quizService.getAll(page, limit, name) }, sendError);
    });

    app.post('/api/v1/quizzes', { onRequest: rejectUnsupportedContentType }, async (request, reply) => {
        if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
            sendErrorBody(reply, { status: 400, error: INVALID_BODY, message: 'Request body must be a JSON object.' });
            return;
        }

        const fault = findFieldFault(request.body as Record<string, unknown>);
        if (fault !== undefined) {
            sendErrorBody(reply, { status: 400, error: VALIDATION_ERROR, message: fault });
            return;
        }

        const unknownFields = Object.keys(request.body).filter(key => !FIELDS.includes(key));
        if (unknownFields.length > 0) {
            sendErrorBody(reply, { status: 400, error: UNKNOWN_FIELDS, message: `Unknown field(s): ${unknownFields.join(', ')}.` });
            return;
        }

        try {
            const created = quizService.createQuiz(request.body as CreateQuizInput);
            reply.status(201).send(created);
        } catch (error) {
            sendError(error, reply);
        }
    });

    app.put('/api/v1/quizzes/:id', async (request, reply) => {
        const { id } = request.params as { id: string };
        const refusal = findUpdateRefusal(request.body, id, uuidValidator);
        if (refusal !== undefined) {
            sendErrorBody(reply, refusal);
            return;
        }

        const { name, question_ids } = request.body as CreateQuizInput;
        try {
            reply.status(200).send(quizService.updateQuiz(id, { name, question_ids }));
        } catch (error) {
            sendError(error, reply);
        }
    });

    function sendError(error: unknown, reply: FastifyReply) {
        if (error instanceof ValidationError) {
            sendErrorBody(reply, { status: 400, error: VALIDATION_ERROR, message: error.message });
        } else if (error instanceof InvalidUuidError) {
            sendErrorBody(reply, { status: 400, error: INVALID_UUID, message: INVALID_UUID_MESSAGE });
        } else if (error instanceof QuestionNotFoundError) {
            sendErrorBody(reply, { status: 404, error: QUESTION_NOT_FOUND, message: `Question not found: ${error.questionId}.` });
        } else if (error instanceof QuizAlreadyExistsError) {
            sendErrorBody(reply, { status: 409, error: QUIZ_ALREADY_EXISTS, message: 'A quiz with this name already exists.' });
        } else if (error instanceof NotFoundError) {
            sendErrorBody(reply, { status: 404, error: NOT_FOUND, message: 'The requested quiz was not found.' });
        } else {
            reply.log.error(error);
            sendErrorBody(reply, { status: 500, error: INTERNAL_SERVER_ERROR, message: 'An unexpected error occurred. Please try again later.' });
        }
    }
}

const BODY_FIELDS: BodyField[] = [
    { name: 'name', expected: 'a string', accepts: value => typeof value === 'string' },
    { name: 'question_ids', expected: 'an array', accepts: Array.isArray }
];

const FIELDS = ['name', 'question_ids'];

const INVALID_UUID_MESSAGE = 'The provided ID is not a valid UUID.';

// A name that is absent, or given more than once, filters nothing.
function readName(name: unknown): string {
    return typeof name === 'string' ? name : '';
}

// A field that is absent or null is not mistyped: it is missing.
function isPresent(value: unknown): boolean {
    return value !== undefined && value !== null;
}

// A mistyped field is judged before a missing one (decision #10).
function findFieldFault(body: Record<string, unknown>): string | undefined {
    return findMistypedField(body) ?? findMissingField(body);
}

function findMistypedField(body: Record<string, unknown>): string | undefined {
    if (isPresent(body.name) && typeof body.name !== 'string') {
        return 'Quiz name must be a string.';
    }
    if (isPresent(body.question_ids) && !Array.isArray(body.question_ids)) {
        return 'Quiz question_ids must be an array.';
    }
    return undefined;
}

function findMissingField(body: Record<string, unknown>): string | undefined {
    const missing = FIELDS.find(field => !isPresent(body[field]));
    return missing === undefined ? undefined : `Quiz ${missing} is required.`;
}

function refusalOf(status: number, error: string, message: string): ErrorBody {
    return { status, error, message };
}

// The refusals of the PUT that the route judges, in the order of decision #179: the id of the path (rank 4), a body that is not an object (5), the id of the body (6), then the fields (7 to 9).
function findUpdateRefusal(body: unknown, id: string, uuidValidator: UuidValidator): ErrorBody | undefined {
    if (!uuidValidator.validate(id)) {
        return refusalOf(400, INVALID_UUID, INVALID_UUID_MESSAGE);
    }
    return findBodyIdRefusal(body, id, uuidValidator) ?? findBodyRefusal(withoutId(body), 'Quiz', BODY_FIELDS);
}

// The id of the body is optional; when it is there (null included) it must be well formed, then the one of the path.
function findBodyIdRefusal(body: unknown, id: string, uuidValidator: UuidValidator): ErrorBody | undefined {
    if (!isJsonObject(body) || !('id' in body)) {
        return undefined;
    }
    if (typeof body.id !== 'string' || !uuidValidator.validate(body.id)) {
        return refusalOf(400, INVALID_UUID, INVALID_UUID_MESSAGE);
    }
    return body.id === id ? undefined : refusalOf(400, ID_MISMATCH, 'The ID in the request body does not match the URL parameter.');
}

// The id is not one of the fields that the update judges.
function withoutId(body: unknown): unknown {
    return isJsonObject(body) ? Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'id')) : body;
}
