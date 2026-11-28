import { FastifyInstance, FastifyReply } from "fastify";
import { ACTIVE_GAME_EXISTS, INTERNAL_SERVER_ERROR, INVALID_BODY, INVALID_UUID, QUIZ_NOT_FOUND, UNKNOWN_FIELDS, VALIDATION_ERROR } from "../common/error-codes";
import { sendErrorBody } from "../common/send-error-body";
import { rejectUnsupportedContentType } from "../common/reject-unsupported-content-type";
import { ActiveGameExistsError } from "./active-game-exists-error";
import { CreateGameInput } from "./create-game-input.interface";
import { GameRouteConfiguration } from "./game-route-configuration.interface";
import { InvalidUuidError } from "./invalid-uuid-error";
import { QuizNotFoundError } from "./quiz-not-found-error";
import { ValidationError } from "./validation-error";

export default async function gameRoute(app: FastifyInstance, options: GameRouteConfiguration) {
    const { gameService, tokenValidator, tokenDecoder, middleware } = options;

    await middleware(app, { tokenValidator: tokenValidator, tokenDecoder: tokenDecoder });

    app.removeContentTypeParser('text/plain');

    app.post('/api/v1/games', { onRequest: rejectUnsupportedContentType }, async (request, reply) => {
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
            reply.status(201).send(gameService.createGame(request.body as CreateGameInput));
        } catch (error) {
            sendError(error, reply);
        }
    });

    function sendError(error: unknown, reply: FastifyReply) {
        if (error instanceof ValidationError) {
            sendErrorBody(reply, { status: 400, error: VALIDATION_ERROR, message: error.message });
        } else if (error instanceof InvalidUuidError) {
            sendErrorBody(reply, { status: 400, error: INVALID_UUID, message: 'The provided ID is not a valid UUID.' });
        } else if (error instanceof QuizNotFoundError) {
            sendErrorBody(reply, { status: 404, error: QUIZ_NOT_FOUND, message: 'The requested quiz was not found.' });
        } else if (error instanceof ActiveGameExistsError) {
            sendErrorBody(reply, { status: 409, error: ACTIVE_GAME_EXISTS, message: 'A game is already active. Delete it before creating a new one.' });
        } else {
            reply.log.error(error);
            sendErrorBody(reply, { status: 500, error: INTERNAL_SERVER_ERROR, message: 'An unexpected error occurred. Please try again later.' });
        }
    }
}

const FIELDS = ['quiz_id', 'participants'];

// A field that is absent or null is not mistyped: it is missing.
function isPresent(value: unknown): boolean {
    return value !== undefined && value !== null;
}

// A mistyped field is judged before a missing one (decision #10).
function findFieldFault(body: Record<string, unknown>): string | undefined {
    return findMistypedField(body) ?? findMissingField(body);
}

function findMistypedField(body: Record<string, unknown>): string | undefined {
    if (isPresent(body.quiz_id) && typeof body.quiz_id !== 'string') {
        return 'Game quiz_id must be a string.';
    }
    if (isPresent(body.participants) && !Array.isArray(body.participants)) {
        return 'Game participants must be an array.';
    }
    return undefined;
}

function findMissingField(body: Record<string, unknown>): string | undefined {
    const missing = FIELDS.find(field => !isPresent(body[field]));
    return missing === undefined ? undefined : `Game ${missing} is required.`;
}
