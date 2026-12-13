import { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ACTIVE_GAME_EXISTS, GAME_ALREADY_STARTED, IMMUTABLE_FIELD, INVALID_TRANSITION, INVALID_UUID, NOT_FOUND, QUIZ_NOT_FOUND, VALIDATION_ERROR } from "../common/error-codes";
import { BodyField, findBodyRefusal, isJsonObject } from "../common/find-body-refusal";
import { NotFoundError } from "../common/not-found-error";
import { ignoreJsonBody, ignoreRequestBody } from "../common/ignore-request-body";
import { ErrorBody, sendErrorBody } from "../common/send-error-body";
import { sendPage } from "../common/send-page";
import { Refusal, sendRefusal } from "../common/send-refusal";
import { rejectUnsupportedContentType } from "../common/reject-unsupported-content-type";
import { ActiveGameExistsError } from "./active-game-exists-error";
import { GameAlreadyStartedError } from "./game-already-started-error";
import { ImmutableFieldError } from "./immutable-field-error";
import { CreateGameInput } from "./create-game-input.interface";
import { GameRouteConfiguration } from "./game-route-configuration.interface";
import { Game } from "./game.interface";
import { InvalidTransitionError } from "./invalid-transition-error";
import { InvalidUuidError } from "./invalid-uuid-error";
import { QuizNotFoundError } from "./quiz-not-found-error";
import { ValidationError } from "./validation-error";

const QUIZ_ID_FIELD: BodyField = { name: 'quiz_id', expected: 'a string', accepts: value => typeof value === 'string' };
const PARTICIPANTS_FIELD: BodyField = { name: 'participants', expected: 'an array', accepts: Array.isArray };
const BODY_FIELDS: BodyField[] = [QUIZ_ID_FIELD, PARTICIPANTS_FIELD];

// The status is the only field of the PATCH, and a field of the PUT; never missing on its own, the update judges the absence of every change after the unknown fields.
const STATUS_FIELD: BodyField = { name: 'status', expected: 'a string', accepts: value => typeof value === 'string', optional: true };

// The fields of a PUT, each optional, judged for their type in this order (CA-32, decision #223).
const REPLACE_FIELDS: BodyField[] = [{ ...QUIZ_ID_FIELD, optional: true }, STATUS_FIELD, { ...PARTICIPANTS_FIELD, optional: true }];

const REFUSALS: Refusal[] = [
    { type: ValidationError, status: 400, error: VALIDATION_ERROR, message: error => error.message },
    { type: InvalidUuidError, status: 400, error: INVALID_UUID, message: 'The provided ID is not a valid UUID.' },
    { type: NotFoundError, status: 404, error: NOT_FOUND, message: 'The requested game was not found.' },
    { type: QuizNotFoundError, status: 404, error: QUIZ_NOT_FOUND, message: 'The requested quiz was not found.' },
    { type: InvalidTransitionError, status: 422, error: INVALID_TRANSITION, message: error => error.message },
    { type: ActiveGameExistsError, status: 409, error: ACTIVE_GAME_EXISTS, message: 'A game is already active. Delete it before creating a new one.' },
    { type: ImmutableFieldError, status: 400, error: IMMUTABLE_FIELD, message: error => error.message },
    { type: GameAlreadyStartedError, status: 409, error: GAME_ALREADY_STARTED, message: 'Participants cannot be changed once the game has started.' }
];

// The handler of a route on the id of a game: the status given, 200 unless said otherwise, with what the service answers for the id, or the refusal.
function answerOfGame(answer: (id: string) => unknown, status = 200) {
    return async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        try {
            reply.status(status).send(answer(id));
        } catch (error) {
            sendRefusal(reply, error, REFUSALS);
        }
    };
}

// The refusals of the body of an update, in the order of decision #10: not an object, a mistyped field, an unknown field, then none of the fields that carry a change
// (judged after the unknown fields, so that a PATCH of participants alone is refused for what it holds, CA-43).
function findUpdateBodyRefusal(body: unknown, fields: BodyField[], changes: string[], message: string): ErrorBody | undefined {
    const refusal = findBodyRefusal(body, 'Game', fields);
    if (refusal !== undefined || (isJsonObject(body) && changes.some(name => (body[name] ?? null) !== null))) {
        return refusal;
    }
    return { status: 400, error: VALIDATION_ERROR, message };
}

const findPatchBodyRefusal = (body: unknown) => findUpdateBodyRefusal(body, [STATUS_FIELD], ['status'], 'Game status is required.');
const findPutBodyRefusal = (body: unknown) => findUpdateBodyRefusal(body, REPLACE_FIELDS, ['status', 'participants'], 'Game status or participants is required.');

// A null field counts as missing, as at the creation: it is not handed to the service.
function presentFieldsOf(body: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries(Object.entries(body).filter(([, value]) => value !== null));
}

export default async function gameRoute(app: FastifyInstance, options: GameRouteConfiguration) {
    await options.middleware(app, { tokenValidator: options.tokenValidator, tokenDecoder: options.tokenDecoder });

    app.removeContentTypeParser('text/plain');

    app.get('/api/v1/games', async (request, reply) => {
        sendPage(request.query as { page?: string, limit?: string }, reply, options.gameService, (error, failed) => sendRefusal(failed, error, REFUSALS));
    });

    app.get('/api/v1/games/:id', answerOfGame(id => options.gameService.getGameById(id)));

    // An update judges the form of the id, then its body, before the service (decision #189).
    const updateJudgedBy = (findBodyRefusalOf: (body: unknown) => ErrorBody | undefined, update: (id: string, fields: Record<string, unknown>) => Game) => async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        if (!options.uuidValidator.validate(id)) {
            sendRefusal(reply, new InvalidUuidError(), REFUSALS);
            return;
        }
        const refusal = findBodyRefusalOf(request.body);
        if (refusal !== undefined) {
            sendErrorBody(reply, refusal);
            return;
        }
        return answerOfGame(gameId => update(gameId, presentFieldsOf(request.body as Record<string, unknown>)))(request, reply);
    };

    app.patch('/api/v1/games/:id', { onRequest: rejectUnsupportedContentType }, updateJudgedBy(findPatchBodyRefusal, (id, fields) => options.gameService.patchGame(id, fields)));

    app.put('/api/v1/games/:id', { onRequest: rejectUnsupportedContentType }, updateJudgedBy(findPutBodyRefusal, (id, fields) => options.gameService.updateGame(id, fields)));

    // The start does not read its body (CA-60): its own plugin gives it a parser that drops whatever is announced as JSON.
    app.register((instance) => {
        ignoreJsonBody(instance);
        instance.post('/api/v1/games/:id/start', answerOfGame(id => options.gameService.startGame(id)));
    });

    // The delete does not read its body either (CA-51), whatever the content type announced, as the other deletes (decision #82): a parser that drops it is given for
    // JSON, and one for any other type.
    app.register((instance) => {
        ignoreRequestBody(instance);
        instance.delete('/api/v1/games/:id', answerOfGame(id => options.gameService.deleteGame(id), 204));
    });

    app.post('/api/v1/games', { onRequest: rejectUnsupportedContentType }, async (request, reply) => {
        const refusal = findBodyRefusal(request.body, 'Game', BODY_FIELDS);
        if (refusal !== undefined) {
            sendErrorBody(reply, refusal);
            return;
        }

        try {
            reply.status(201).send(options.gameService.createGame(request.body as CreateGameInput));
        } catch (error) {
            sendRefusal(reply, error, REFUSALS);
        }
    });
}
