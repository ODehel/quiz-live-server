import { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { QuestionRouteConfiguration } from "./question-route-configuration.interface";
import { CreateMcqInput } from "./create-mcq-input.interface";
import { CreateSpeedInput } from "./create-speed-input.interface";
import { InvalidThemeError } from "./invalid-theme-error";
import { InvalidUuidError } from "../common/invalid-uuid-error";
import { InvalidFilterError } from "./invalid-filter-error";
import { ValidationError } from "../common/validation-error";
import { ConflictError } from "../common/conflict-error";
import { QuestionInQuizError } from "./question-in-quiz-error";
import { QuestionInGameError } from "./question-in-game-error";
import { TypeChangeNotAllowedError } from "./type-change-not-allowed-error";
import { UnknownFieldsError } from "./unknown-fields-error";
import { QuestionFilterQuery } from "./question-filter.interface";
import { Question } from "./question.interface";
import { sendPage } from "../common/send-page";
import { INVALID_FILTER, QUESTION_IN_GAME, QUESTION_IN_QUIZ } from "../common/error-codes";
import { NotFoundError } from "../common/not-found-error";
import { sendErrorBody } from "../common/send-error-body";
import { rejectInvalidBodyId } from "../common/reject-invalid-body-id";
import { isJsonObject } from "../common/find-body-refusal";
import { rejectUnsupportedContentType } from "../common/reject-unsupported-content-type";
import { removeTextPlainParser } from "../common/remove-text-plain-parser";
import questionMediaRoute from "./question-media-route";
import Ajv from "ajv";

const CONFLICT_RESPONSES = [
    { type: ConflictError, body: { error: 'QUESTION_ALREADY_EXISTS', message: 'A question with this title already exists.' } },
    { type: QuestionInQuizError, body: { error: QUESTION_IN_QUIZ, message: 'Cannot delete this question: it belongs to one or more quizzes.' } },
    { type: QuestionInGameError, body: { error: QUESTION_IN_GAME, message: 'Cannot delete this question: it was played in a game.' } }
];

type SchemaViolation = { keyword: string, instancePath: string, params: { missingProperty?: string, additionalProperty?: string } };

export default async function questionRoute(app: FastifyInstance, options: QuestionRouteConfiguration) {
    const { questionService, uuidValidator, tokenValidator, tokenDecoder, middleware } = options;

    await middleware(app, { tokenValidator: tokenValidator, tokenDecoder: tokenDecoder });

    removeTextPlainParser(app);

    const ajv = new Ajv({ allErrors: true });
    app.setValidatorCompiler(({ schema }) => ajv.compile(schema));

    app.post('/api/v1/questions', {
        onRequest: rejectUnsupportedContentType,
        attachValidation: true,
        schema: {
            body: {
                type: 'object',
                properties: {
                    type: {},
                    theme_id: {},
                    title: { type: 'string' },
                    correct_answer: { type: 'string' },
                    choices: {},
                    level: {},
                    time_limit: {},
                    points: {}
                },
                if: { properties: { type: { const: 'MCQ' } }, required: ['type'] },
                then: { required: ['choices'], properties: { choices: { type: 'array', items: { type: 'string' } } } },
                required: ['theme_id', 'title', 'type', 'level', 'time_limit', 'points', 'correct_answer'],
                additionalProperties: false
            }
        }
    }, async (request, reply) => {

        if (request.validationError) {
            const violations = request.validationError.validation as SchemaViolation[];
            const typeViolations = violations.filter(v => v.keyword === 'type').map(v => v.instancePath);
            if (typeViolations.length > 0) {
                sendFirstTypeViolation(reply, typeViolations);
                return;
            }

            const missingFields = violations
                .map(v => v.params.missingProperty)
                .filter((f): f is string => f !== undefined);

            if (missingFields.length > 0) {
                sendMissingFields(reply, missingFields);
                return;
            }

            const unknownFields = violations.map(v => v.params.additionalProperty).join(', ');
            sendUnknownFields(reply, unknownFields);
            return;
        }

        const input = request.body as CreateMcqInput | CreateSpeedInput;

        try {
            const created = questionService.createQuestion(input);
            reply.status(201).send(created);
        } catch (error) {
            sendError(error, reply);
        }
    });

    app.get('/api/v1/questions/:id', async (request, reply) => {
        const { id } = request.params as { id: string };

        if (!uuidValidator.validate(id)) {
            sendInvalidUuid(reply);
            return;
        }

        try {
            const question = questionService.getQuestionById(id);
            reply.status(200).send(question);
        } catch (error) {
            sendError(error, reply);
        }
    });

    app.get('/api/v1/questions', async (request, reply) => {
        const query = request.query as { page?: string, limit?: string } & QuestionFilterQuery;
        sendPage(query, reply, { getAll: (page, limit) => questionService.getAll(page, limit, query) }, sendListError);
    });

    // An update judges the form of the id of the path, then the body being an object, before anything else (decision #102).
    function readUpdate(request: FastifyRequest, reply: FastifyReply): { id: string, body: Record<string, unknown> } | undefined {
        const { id } = request.params as { id: string };

        if (!uuidValidator.validate(id)) {
            sendInvalidUuid(reply);
            return undefined;
        }

        const body: unknown = request.body;

        if (!isJsonObject(body)) {
            sendInvalidBody(reply);
            return undefined;
        }

        return { id, body };
    }

    function answerUpdate(reply: FastifyReply, update: () => Question) {
        try {
            reply.status(200).send(update());
        } catch (error) {
            sendError(error, reply);
        }
    }

    app.put('/api/v1/questions/:id', { onRequest: rejectUnsupportedContentType }, async (request, reply) => {
        const update = readUpdate(request, reply);

        if (update === undefined || rejectInvalidBodyId(update.body, update.id, uuidValidator, reply)) {
            return;
        }

        answerUpdate(reply, () => questionService.updateQuestion(update.id, update.body as unknown as CreateMcqInput | CreateSpeedInput));
    });

    app.patch('/api/v1/questions/:id', { onRequest: rejectUnsupportedContentType }, async (request, reply) => {
        const update = readUpdate(request, reply);

        if (update !== undefined) {
            answerUpdate(reply, () => questionService.patchQuestion(update.id, update.body));
        }
    });

    app.register((instance) => {
        for (const contentType of ['application/json', 'text/plain']) {
            instance.addContentTypeParser(contentType, { parseAs: 'string' }, (_req, _body, done) => {
                done(null, null);
            });
        }
        instance.delete('/api/v1/questions/:id', async (request, reply) => {
            const { id } = request.params as { id: string };

            if (!uuidValidator.validate(id)) {
                sendInvalidUuid(reply);
                return;
            }

            try {
                await questionService.deleteQuestion(id);
                reply.status(204).send();
            } catch (error) {
                sendError(error, reply);
            }
        });
    });

    app.register(questionMediaRoute, options);

    // The schema has no other type violation than these five: the body itself, then the fields in the order of the decisions #10 and #25.
    function sendFirstTypeViolation(reply: FastifyReply, paths: string[]) {
        if (paths.includes('/correct_answer')) {
            sendCorrectAnswerNotAString(reply);
        } else if (paths.some(path => path.startsWith('/choices/'))) {
            sendChoicesNotOnlyStrings(reply);
        } else if (paths.includes('/choices')) {
            sendChoicesNotAnArray(reply);
        } else if (paths.includes('/title')) {
            sendTitleNotAString(reply);
        } else {
            sendInvalidBody(reply);
        }
    }

    function sendMissingFields(reply: FastifyReply, missingFields: string[]) {
        const missingFieldsList = missingFields.join(', ');
        const verb = missingFields.length > 1 ? 'are' : 'is';

        sendErrorBody(reply, {
            status: 400,
            error: 'VALIDATION_ERROR',
            message: `Question ${missingFieldsList} ${verb} required.`
        });
    }

    function sendChoicesNotOnlyStrings(reply: FastifyReply) {
        sendErrorBody(reply, {
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question choices must contain only strings.'
        });
    }

    function sendChoicesNotAnArray(reply: FastifyReply) {
        sendErrorBody(reply, {
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question choices must be an array.'
        });
    }

    function sendCorrectAnswerNotAString(reply: FastifyReply) {
        sendErrorBody(reply, {
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question correct_answer must be a string.'
        });
    }

    function sendTitleNotAString(reply: FastifyReply) {
        sendErrorBody(reply, {
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question title must be a string.'
        });
    }

    function sendInvalidBody(reply: FastifyReply) {
        sendErrorBody(reply, {
            status: 400,
            error: 'INVALID_BODY',
            message: 'Request body must be a JSON object.'
        });
    }

    function sendListError(error: unknown, reply: FastifyReply) {
        if (error instanceof InvalidFilterError) {
            sendErrorBody(reply, { status: 400, error: INVALID_FILTER, message: 'Invalid filter parameters.' });
        } else {
            sendError(error, reply);
        }
    }

    function sendError(error: unknown, reply: FastifyReply) {
        const conflict = CONFLICT_RESPONSES.find(({ type }) => error instanceof type);

        if (error instanceof InvalidThemeError) {
            sendErrorBody(reply, {
                status: 400,
                error: 'INVALID_THEME',
                message: 'The provided theme_id does not reference an existing theme.'
            });
        } else if (error instanceof InvalidUuidError) {
            sendInvalidUuid(reply);
        } else if (error instanceof ValidationError) {
            sendErrorBody(reply, {
                status: 400,
                error: 'VALIDATION_ERROR',
                message: error.message
            });
        } else if (error instanceof UnknownFieldsError) {
            sendUnknownFields(reply, error.fields.join(', '));
        } else if (error instanceof NotFoundError) {
            sendErrorBody(reply, {
                status: 404,
                error: 'NOT_FOUND',
                message: 'The requested question was not found.'
            });
        } else if (error instanceof TypeChangeNotAllowedError) {
            sendErrorBody(reply, {
                status: 400,
                error: 'TYPE_CHANGE_NOT_ALLOWED',
                message: 'The type of an existing question cannot be changed.'
            });
        } else if (conflict !== undefined) {
            sendErrorBody(reply, { status: 409, ...conflict.body });
        } else {
            reply.log.error(error);
            sendErrorBody(reply, {
                status: 500,
                error: 'INTERNAL_SERVER_ERROR',
                message: 'An unexpected error occurred. Please try again later.'
            });
        }
    }

    function sendInvalidUuid(reply: FastifyReply) {
        sendErrorBody(reply, {
            status: 400,
            error: 'INVALID_UUID',
            message: 'The provided ID is not a valid UUID.'
        });
    }

    function sendUnknownFields(reply: FastifyReply, unknownFields: string) {
        sendErrorBody(reply, {
            status: 400,
            error: 'UNKNOWN_FIELDS',
            message: `Unknown field(s): ${unknownFields}.`
        });
    }
}
