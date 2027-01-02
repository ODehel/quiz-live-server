import { INTERNAL_ERROR_BODY } from "../test-support/internal-error-body";
import { IGNORED_REQUEST_BODIES } from "../test-support/ignored-request-bodies";
import Fastify, { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it, vi } from "vitest";
import questionRoute from './question-route';
import { QuestionService } from './question-service.interface';
import { Question } from './question.interface';
import { InvalidThemeError } from './invalid-theme-error';
import { InvalidUuidError } from '../common/invalid-uuid-error';
import { InvalidFilterError } from './invalid-filter-error';
import { ValidationError } from '../common/validation-error';
import { ConflictError } from '../common/conflict-error';
import { TypeChangeNotAllowedError } from './type-change-not-allowed-error';
import { UnknownFieldsError } from './unknown-fields-error';
import { NotFoundError } from '../common/not-found-error';
import { QuestionInQuizError } from './question-in-quiz-error';
import { QuestionInGameError } from './question-in-game-error';
import { QuestionBeingPlayedError } from './question-being-played-error';
import authenticationMiddleware from '../authentication/authentication-middleware';
import { TokenValidator } from '../authentication/token-validator.interface';
import { TokenDecoder } from '../authentication/token-decoder.interface';
import { UserRole } from '../users/user-role';
import { UuidFormatValidator } from '../infrastructure/uuid-format-validator';

let app: FastifyInstance;
let mockQuestionService: QuestionService;
let mockTokenValidator: TokenValidator;
let mockTokenDecoder: TokenDecoder;

const anyString: unknown = expect.any(String);
const sqliteBusyError: unknown = expect.objectContaining({ message: 'SQLITE_BUSY: database is locked' });

beforeEach(() => {
    mockQuestionService = {
        createQuestion: vi.fn().mockReturnValue({
            id: '019d92d2-e1f6-7d05-9803-3948dbc4c416',
            type: 'MCQ',
            theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
            title: 'Quelle est la capitale de la France ?',
            choices: ['Paris', 'Lyon', 'Marseille', 'Toulouse'],
            correct_answer: 'Paris',
            level: 1,
            time_limit: 30,
            points: 10,
            image_path: null,
            audio_path: null,
            created_at: new Date().toISOString(),
            last_updated_at: null
        }),
        getQuestionById: vi.fn(),
        getAll: vi.fn(),
        updateQuestion: vi.fn(),
        patchQuestion: vi.fn(),
        deleteQuestion: vi.fn()
    };
    mockTokenValidator = { validateToken: vi.fn(), inspectToken: vi.fn() };
    mockTokenDecoder = { decode: vi.fn() };
    const mockMiddleware = async () => { };
    app = Fastify();
    app.register(questionRoute, { questionService: mockQuestionService, mediaService: { upload: vi.fn(), remove: vi.fn() }, uuidValidator: new UuidFormatValidator(), tokenValidator: mockTokenValidator, tokenDecoder: mockTokenDecoder, middleware: mockMiddleware });
});

describe('US-005/CA-1 - Create an MCQ question', () => {
    it('should create a new question successfully', async () => {
        const input = {
            type: 'MCQ',
            theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
            title: 'Quelle est la capitale de la France ?',
            choices: ['Paris', 'Lyon', 'Marseille', 'Toulouse'],
            correct_answer: 'Paris',
            level: 1,
            time_limit: 30,
            points: 10
        };
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input)
        });
        expect(response.statusCode).toBe(201);
        expect(response.json()).toEqual({
            id: '019d92d2-e1f6-7d05-9803-3948dbc4c416',
            type: 'MCQ',
            theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
            title: 'Quelle est la capitale de la France ?',
            choices: ['Paris', 'Lyon', 'Marseille', 'Toulouse'],
            correct_answer: 'Paris',
            level: 1,
            time_limit: 30,
            points: 10,
            image_path: null,
            audio_path: null,
            created_at: anyString,
            last_updated_at: null
        });
        expect(mockQuestionService.createQuestion).toHaveBeenCalledWith(input);
    });
});

describe('US-005/CA-2 - Create a SPEED question', () => {
    it('should create a new SPEED question successfully', async () => {
        mockQuestionService.createQuestion = vi.fn().mockReturnValue({
            id: '019d92d2-e1f6-7d05-9803-3948dbc4c416',
            type: 'SPEED',
            theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
            title: 'Quel est le plus grand océan du monde ?',
            correct_answer: 'Pacifique',
            level: 2,
            time_limit: 15,
            points: 20,
            image_path: null,
            audio_path: null,
            created_at: new Date().toISOString(),
            last_updated_at: null
        });
        const input = {
            type: 'SPEED',
            theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
            title: 'Quel est le plus grand océan du monde ?',
            correct_answer: 'Pacifique',
            level: 2,
            time_limit: 15,
            points: 20
        };
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input)
        });
        expect(response.statusCode).toBe(201);
        expect(response.json()).toEqual({
            id: '019d92d2-e1f6-7d05-9803-3948dbc4c416',
            type: 'SPEED',
            theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
            title: 'Quel est le plus grand océan du monde ?',
            correct_answer: 'Pacifique',
            level: 2,
            time_limit: 15,
            points: 20,
            image_path: null,
            audio_path: null,
            created_at: anyString,
            last_updated_at: null
        });
        expect(mockQuestionService.createQuestion).toHaveBeenCalledWith(input);
    });
});

describe('US-005/CA-5 - Reject a question whose title is already taken', () => {
    it('should translate a ConflictError into a 409 QUESTION_ALREADY_EXISTS response', async () => {
        mockQuestionService.createQuestion = vi.fn(() => {
            throw new ConflictError();
        });

        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            payload: {
                type: 'MCQ',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'QUELLE EST LA CAPITALE DE LA FRANCE ?',
                choices: ['Paris', 'Lyon', 'Marseille', 'Toulouse'],
                correct_answer: 'Paris',
                level: 1,
                time_limit: 30,
                points: 10
            }
        });

        expect(response.statusCode).toBe(409);
        expect(response.json()).toEqual({
            status: 409,
            error: 'QUESTION_ALREADY_EXISTS',
            message: 'A question with this title already exists.'
        });
    });
});

describe('US-005/CA-6 - Reject a question with an invalid type', () => {
    it('should translate the ValidationError into a 400 VALIDATION_ERROR response carrying its message', async () => {
        mockQuestionService.createQuestion = vi.fn(() => {
            throw new ValidationError('Question type must be MCQ or SPEED.');
        });

        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            payload: {
                type: 'OPEN',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Qui a peint la Joconde ?',
                correct_answer: 'Léonard de Vinci',
                level: 3,
                time_limit: 30,
                points: 10
            }
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question type must be MCQ or SPEED.'
        });
    });
});

describe('US-005/CA-7 - Reject a question referencing a non-existent theme', () => {
    it('should translate an InvalidThemeError into a 400 INVALID_THEME response', async () => {
        mockQuestionService.createQuestion = vi.fn(() => {
            throw new InvalidThemeError();
        });

        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            payload: {
                type: 'SPEED',
                theme_id: '018e4f5a-0000-0000-0000-000000000000',
                title: 'Qui a peint la Joconde ?',
                correct_answer: 'Léonard de Vinci',
                level: 3,
                time_limit: 30,
                points: 10
            }
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_THEME',
            message: 'The provided theme_id does not reference an existing theme.'
        });
    });
});

describe('US-005/CA-15 - Reject a question with an invalid points', () => {
    it('should translate a ValidationError into a 400 VALIDATION_ERROR response', async () => {
        mockQuestionService.createQuestion = vi.fn(() => {
            throw new ValidationError();
        });

        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            payload: {
                type: 'SPEED',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Quelle est la vitesse de la lumière ?',
                correct_answer: '300 000 km/s',
                level: 3,
                time_limit: 30,
                points: 100
            }
        });

        expect(response.statusCode).toBe(400);
        expect(response.json<{ error: string }>().error).toBe('VALIDATION_ERROR');
    });
});

describe('US-005/CA-18 - Reject a question carrying a media path', () => {
    it.each(['image_path', 'audio_path'])('should reject a body containing %s with a 400 UNKNOWN_FIELDS response naming the field', async (mediaField) => {
        const input = {
            type: 'SPEED',
            theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
            title: "Quel est le symbole chimique de l'argent ?",
            correct_answer: 'Ag',
            level: 2,
            time_limit: 15,
            points: 10,
            [mediaField]: '/media/argent'
        };
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input)
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'UNKNOWN_FIELDS',
            message: `Unknown field(s): ${mediaField}.`
        });
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });
});

describe('US-005/CA-19 - Reject a question carrying a field outside the allowed ones', () => {
    it('should reject a body containing difficulty with a 400 UNKNOWN_FIELDS response naming the field', async () => {
        const input = {
            type: 'SPEED',
            theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
            title: "Quel est le symbole chimique de l'argent ?",
            correct_answer: 'Ag',
            level: 2,
            time_limit: 15,
            points: 10,
            difficulty: 'hard'
        };
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input)
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'UNKNOWN_FIELDS',
            message: 'Unknown field(s): difficulty.'
        });
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });

    it('should name every unknown field in the 400 UNKNOWN_FIELDS response', async () => {
        const input = {
            type: 'SPEED',
            theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
            title: "Quel est le symbole chimique de l'argent ?",
            correct_answer: 'Ag',
            level: 2,
            time_limit: 15,
            points: 10,
            difficulty: 'hard',
            hint: 'Argentum'
        };
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input)
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'UNKNOWN_FIELDS',
            message: 'Unknown field(s): difficulty, hint.'
        });
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });
});

describe('error-codes/INVALID_BODY - Reject a question whose body is not a JSON object', () => {
    it('should reject an array body with a 400 INVALID_BODY response without calling the service', async () => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify([])
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_BODY',
            message: 'Request body must be a JSON object.'
        });
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });
});

describe('error-codes/INVALID_BODY - Reject an update whose body is not a JSON object (decision #102)', () => {
    it.each([
        ['null', 'null'],
        ['an array', '[]'],
        ['a number', '42'],
        ['a string', '"x"'],
        ['a boolean', 'true']
    ])('should reject %s with a 400 INVALID_BODY response without calling the service', async (_label, rawBody) => {
        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/questions/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'Content-Type': 'application/json' },
            body: rawBody
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_BODY',
            message: 'Request body must be a JSON object.'
        });
        expect(mockQuestionService.updateQuestion).not.toHaveBeenCalled();
    });

    it('should judge the id of the path before the body', async () => {
        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/questions/not-a-uuid',
            headers: { 'Content-Type': 'application/json' },
            body: 'null'
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({ error: 'INVALID_UUID' });
    });
});

describe('US-005/CA-9 - Reject an MCQ question whose choices is not an array', () => {
    it.each([
        ['null', null],
        ['a string', 'Paris'],
        ['a number', 4],
        ['a boolean', true],
        ['an object', { first: 'Paris' }]
    ])('should reject choices being %s with a 400 VALIDATION_ERROR response without calling the service', async (_label, notAnArray) => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'MCQ',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Quelle est la capitale de la France ?',
                choices: notAnArray,
                correct_answer: 'Paris',
                level: 1,
                time_limit: 30,
                points: 10
            })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question choices must be an array.'
        });
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });
});

describe('US-005/CA-9 - Reject an MCQ question whose choices contain a non-string entry', () => {
    it('should reject choices made of numbers with a 400 VALIDATION_ERROR response without calling the service', async () => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'MCQ',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Quelle est la capitale de la France ?',
                choices: [1, 2, 3, 4],
                correct_answer: 'Paris',
                level: 1,
                time_limit: 30,
                points: 10
            })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question choices must contain only strings.'
        });
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });
});

describe('US-005/CA-11 - Leave the entries of SPEED choices to the service', () => {
    it('should hand a SPEED question whose choices are numbers over to the service', async () => {
        const input = {
            type: 'SPEED',
            theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
            title: 'Quelle est la capitale de la France ?',
            choices: [1, 2],
            correct_answer: 'Paris',
            level: 1,
            time_limit: 30,
            points: 10
        };
        await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input)
        });
        expect(mockQuestionService.createQuestion).toHaveBeenCalledWith(input);
    });
});

describe('US-005/CA-4 - Reject a question whose title is not a string', () => {
    it.each([
        ['a number', 42],
        ['null', null],
        ['a boolean', true],
        ['an array', []],
        ['an object', {}]
    ])('should reject a title that is %s with a 400 VALIDATION_ERROR response without calling the service', async (_label, title) => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'MCQ',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title,
                choices: ['Paris', 'Lyon', 'Marseille', 'Toulouse'],
                correct_answer: 'Paris',
                level: 1,
                time_limit: 30,
                points: 10
            })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question title must be a string.'
        });
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });
});

describe('US-005/CA-4 - Reject a SPEED question whose title is not a string', () => {
    it('should reject a SPEED question whose title is a number with a 400 VALIDATION_ERROR response without calling the service', async () => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'SPEED',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 42,
                correct_answer: 'Paris',
                level: 1,
                time_limit: 30,
                points: 10
            })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question title must be a string.'
        });
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });
});

describe('US-005/CA-10 - Reject a question whose correct_answer is not a string', () => {
    it.each([
        ['a number', 42],
        ['null', null],
        ['a boolean', true],
        ['an array', []],
        ['an object', {}]
    ])('should reject a correct_answer that is %s with a 400 VALIDATION_ERROR response without calling the service', async (_label, correctAnswer) => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'MCQ',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Quelle est la capitale de la France ?',
                choices: ['Paris', 'Lyon', 'Marseille', 'Toulouse'],
                correct_answer: correctAnswer,
                level: 1,
                time_limit: 30,
                points: 10
            })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question correct_answer must be a string.'
        });
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });
});

describe('US-005/CA-12 - Reject a SPEED question whose correct_answer is not a string', () => {
    it('should reject a SPEED question whose correct_answer is a number with a 400 VALIDATION_ERROR response without calling the service', async () => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'SPEED',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Quelle est la capitale de la France ?',
                correct_answer: 42,
                level: 1,
                time_limit: 30,
                points: 10
            })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question correct_answer must be a string.'
        });
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });
});

describe('error-codes/VALIDATION_ERROR - Report a mistyped title before a missing or an unknown field', () => {
    it('should report the mistyped title only when points is also missing', async () => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'MCQ',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 42,
                choices: ['Paris', 'Lyon', 'Marseille', 'Toulouse'],
                correct_answer: 'Paris',
                level: 1,
                time_limit: 30
            })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question title must be a string.'
        });
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });

    it('should report the mistyped title only when the body also contains an unknown field', async () => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'MCQ',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 42,
                choices: ['Paris', 'Lyon', 'Marseille', 'Toulouse'],
                correct_answer: 'Paris',
                level: 1,
                time_limit: 30,
                points: 10,
                difficulty: 1
            })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question title must be a string.'
        });
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });
});

describe('error-codes/VALIDATION_ERROR - Report mistyped choices before a mistyped title', () => {
    it('should report the choices only when choices is not an array and the title is not a string', async () => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'MCQ',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 42,
                choices: null,
                correct_answer: 'Paris',
                level: 1,
                time_limit: 30,
                points: 10
            })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question choices must be an array.'
        });
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });
});

describe('error-codes/VALIDATION_ERROR - Reject a question missing a required field', () => {
    it.each(['theme_id', 'title', 'type', 'level', 'time_limit', 'points', 'correct_answer'])('should reject a body without %s with a 400 VALIDATION_ERROR response without calling the service', async (missingField) => {
        const body: Record<string, unknown> = {
            type: 'SPEED',
            theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
            title: 'Quelle est la capitale de la France ?',
            correct_answer: 'Paris',
            level: 1,
            time_limit: 30,
            points: 10
        };
        delete body[missingField];

        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'VALIDATION_ERROR',
            message: `Question ${missingField} is required.`
        });
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });

    it('should name every missing field in a single 400 VALIDATION_ERROR response without calling the service', async () => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                points: 10,
                type: 'SPEED',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                correct_answer: 'Paris',
                level: 1
            })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question title, time_limit are required.'
        });
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });

    it('should name correct_answer along with another missing field in a single 400 VALIDATION_ERROR response without calling the service', async () => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'SPEED',
                title: 'Quelle est la capitale de la France ?',
                level: 1,
                time_limit: 30,
                points: 10
            })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question theme_id, correct_answer are required.'
        });
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });

    it('should name the missing field only when the body also contains an unknown field, with a 400 VALIDATION_ERROR response without calling the service', async () => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'SPEED',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                correct_answer: 'Paris',
                level: 1,
                time_limit: 30,
                points: 10,
                difficulty: 3
            })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question title is required.'
        });
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });

    it('should reject an MCQ body without choices with a 400 VALIDATION_ERROR response without calling the service', async () => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'MCQ',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Quelle est la capitale de la France ?',
                correct_answer: 'Paris',
                level: 1,
                time_limit: 30,
                points: 10
            })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question choices is required.'
        });
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });
});

describe('US-005/CA-50 - Refuse a missing or rejected token on every questions route', () => {
    const questionId = '019d92d2-e1f6-7d05-9803-3948dbc4c416';
    const body = JSON.stringify({
        type: 'MCQ',
        theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
        title: 'Quelle est la capitale de la France ?',
        choices: ['Paris', 'Lyon', 'Marseille', 'Toulouse'],
        correct_answer: 'Paris',
        level: 1,
        time_limit: 30,
        points: 10
    });
    const routes = [
        { name: 'POST /api/v1/questions', method: 'POST', url: '/api/v1/questions', service: 'createQuestion', body },
        { name: 'GET /api/v1/questions', method: 'GET', url: '/api/v1/questions', service: 'getAll', body: undefined },
        { name: 'GET /api/v1/questions/:id', method: 'GET', url: `/api/v1/questions/${questionId}`, service: 'getQuestionById', body: undefined },
        { name: 'PUT /api/v1/questions/:id', method: 'PUT', url: `/api/v1/questions/${questionId}`, service: 'updateQuestion', body },
        { name: 'DELETE /api/v1/questions/:id', method: 'DELETE', url: `/api/v1/questions/${questionId}`, service: 'deleteQuestion', body: undefined }
    ] as const;
    const tokens = [
        { tokenName: 'without a token', authorization: undefined, validatorAnswer: true },
        { tokenName: 'with a token the validator rejects', authorization: 'Bearer an-invalid-or-expired-token', validatorAnswer: false }
    ] as const;
    const cases = routes.flatMap((route) => tokens.map((token) => ({ ...route, ...token })));

    beforeEach(() => {
        mockTokenDecoder = { decode: vi.fn() };
    });
    it.each(cases)('should answer $name $tokenName with the standard 401 body and not call the service', async ({ method, url, service, body, authorization, validatorAnswer }) => {
        // Without a token the validator would accept anything: only the absence of the token may produce the 401.
        mockTokenValidator = { validateToken: vi.fn().mockReturnValue(validatorAnswer), inspectToken: vi.fn() };
        app = Fastify();
        app.register(questionRoute, { questionService: mockQuestionService, mediaService: { upload: vi.fn(), remove: vi.fn() }, uuidValidator: new UuidFormatValidator(), tokenValidator: mockTokenValidator, tokenDecoder: mockTokenDecoder, middleware: authenticationMiddleware });
        const response = await app.inject({
            method,
            url,
            headers: {
                ...(authorization === undefined ? {} : { 'Authorization': authorization }),
                ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
            },
            body
        });
        expect(response.statusCode).toBe(401);
        expect(response.json()).toEqual({
            status: 401,
            error: 'UNAUTHORIZED',
            message: 'Authentication token is missing or invalid.'
        });
        expect(mockQuestionService[service]).not.toHaveBeenCalled();
    });
});

describe('US-005/CA-51 - Refuse a buzzer on every questions route', () => {
    const questionId = '019d92d2-e1f6-7d05-9803-3948dbc4c416';
    const body = JSON.stringify({
        type: 'MCQ',
        theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
        title: 'Quelle est la capitale de la France ?',
        choices: ['Paris', 'Lyon', 'Marseille', 'Toulouse'],
        correct_answer: 'Paris',
        level: 1,
        time_limit: 30,
        points: 10
    });
    const routes = [
        { name: 'POST /api/v1/questions', method: 'POST', url: '/api/v1/questions', service: 'createQuestion', body },
        { name: 'GET /api/v1/questions', method: 'GET', url: '/api/v1/questions', service: 'getAll', body: undefined },
        { name: 'GET /api/v1/questions/:id', method: 'GET', url: `/api/v1/questions/${questionId}`, service: 'getQuestionById', body: undefined },
        { name: 'PUT /api/v1/questions/:id', method: 'PUT', url: `/api/v1/questions/${questionId}`, service: 'updateQuestion', body },
        { name: 'DELETE /api/v1/questions/:id', method: 'DELETE', url: `/api/v1/questions/${questionId}`, service: 'deleteQuestion', body: undefined }
    ] as const;

    beforeEach(() => {
        mockTokenValidator = { validateToken: vi.fn().mockReturnValue(true), inspectToken: vi.fn() };
        mockTokenDecoder = { decode: vi.fn().mockReturnValue({ role: UserRole.PLAYER }) };
        app = Fastify();
        app.register(questionRoute, { questionService: mockQuestionService, mediaService: { upload: vi.fn(), remove: vi.fn() }, uuidValidator: new UuidFormatValidator(), tokenValidator: mockTokenValidator, tokenDecoder: mockTokenDecoder, middleware: authenticationMiddleware });
    });
    it.each(routes)('should answer $name with the standard 403 body and not call the service', async ({ method, url, service, body }) => {
        const response = await app.inject({
            method,
            url,
            headers: { 'Authorization': 'Bearer a-buzzer-token', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
            body
        });
        expect(response.statusCode).toBe(403);
        expect(response.json()).toEqual({
            status: 403,
            error: 'FORBIDDEN',
            message: 'You do not have permission to perform this action.'
        });
        expect(mockQuestionService[service]).not.toHaveBeenCalled();
    });
});

describe('US-005/CA-54 - Hide technical details of an unexpected error', () => {
    it('should translate an unexpected error into a 500 INTERNAL_SERVER_ERROR response without technical details', async () => {
        mockQuestionService.createQuestion = vi.fn(() => {
            throw new Error('SQLITE_BUSY: database is locked');
        });

        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            payload: {
                type: 'SPEED',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Qui a peint la Joconde ?',
                correct_answer: 'Léonard de Vinci',
                level: 3,
                time_limit: 20,
                points: 15
            }
        });

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(INTERNAL_ERROR_BODY);
    });
});

describe('US-005/CA-54 - Log the technical details of an unexpected error', () => {
    let logLines: string[];

    beforeEach(() => {
        logLines = [];
        app = Fastify({
            logger: {
                level: 'error',
                stream: { write: (line: string) => { logLines.push(line); } }
            }
        });
        app.register(questionRoute, { questionService: mockQuestionService, mediaService: { upload: vi.fn(), remove: vi.fn() }, uuidValidator: new UuidFormatValidator(), tokenValidator: mockTokenValidator, tokenDecoder: mockTokenDecoder, middleware: async () => { } });
    });

    it('should log the unexpected error with its technical message at error level', async () => {
        mockQuestionService.createQuestion = vi.fn(() => {
            throw new Error('SQLITE_BUSY: database is locked');
        });

        await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            payload: {
                type: 'SPEED',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Qui a peint la Joconde ?',
                correct_answer: 'Léonard de Vinci',
                level: 3,
                time_limit: 20,
                points: 15
            }
        });

        const logs = logLines.map(line => parseJson<Record<string, unknown>>(line));
        expect(logs).toContainEqual(expect.objectContaining({
            level: 50,
            err: sqliteBusyError
        }));
    });

    it('should log the unexpected error of the list with its technical message at error level', async () => {
        mockQuestionService.getAll = vi.fn(() => {
            throw new Error('SQLITE_BUSY: database is locked');
        });

        await app.inject({ method: 'GET', url: '/api/v1/questions' });

        const logs = logLines.map(line => parseJson<Record<string, unknown>>(line));
        expect(logs).toContainEqual(expect.objectContaining({
            level: 50,
            err: sqliteBusyError
        }));
    });
});

describe('US-005/CA-21 - Get an MCQ question by its id', () => {
    it('should return the MCQ question with its choices', async () => {
        const id = '019d92d2-e1f6-7d05-9803-3948dbc4c416';
        const mcqQuestion = {
            id: id, type: 'MCQ', theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a', title: 'Quelle est la capitale de la France ?',
            choices: ['Paris', 'Lyon', 'Marseille', 'Toulouse'], correct_answer: 'Paris', level: 1, time_limit: 30, points: 10,
            image_path: null, audio_path: null, created_at: '2026-09-26T09:00:00.000Z', last_updated_at: null
        } as Question;
        mockQuestionService.getQuestionById = vi.fn().mockReturnValue(mcqQuestion);

        const response = await app.inject({ method: 'GET', url: `/api/v1/questions/${id}` });

        expect(mockQuestionService.getQuestionById).toHaveBeenCalledWith(id);
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(mcqQuestion);
    });
});

describe('US-005/CA-23 - Get a question by an unknown id', () => {
    it('should reply 404 NOT_FOUND with the standard error body', async () => {
        mockQuestionService.getQuestionById = vi.fn(() => {
            throw new NotFoundError();
        });

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions/018e4f5a-0000-0000-0000-000000000000' });

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({
            status: 404,
            error: 'NOT_FOUND',
            message: 'The requested question was not found.'
        });
    });
});

describe('US-005/CA-24 - Get a question by a malformed id', () => {
    it('should reply 400 INVALID_UUID with the standard error body without calling the service', async () => {
        const response = await app.inject({ method: 'GET', url: '/api/v1/questions/not-a-valid-uuid' });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_UUID',
            message: 'The provided ID is not a valid UUID.'
        });
        expect(mockQuestionService.getQuestionById).not.toHaveBeenCalled();
    });
});

describe('US-005/CA-54 - Hide technical details of an unexpected error on GET /:id', () => {
    it('should translate an unexpected error into a 500 INTERNAL_SERVER_ERROR response without technical details', async () => {
        mockQuestionService.getQuestionById = vi.fn(() => {
            throw new Error('SQLITE_BUSY: database is locked');
        });

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions/018e4f5a-0000-0000-0000-000000000000' });

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(INTERNAL_ERROR_BODY);
    });
});

describe('US-005/CA-44 - Delete an existing question', () => {
    it('should ask the service to delete the question and reply 204 without a body', async () => {
        const id = '019d92d2-e1f6-7d05-9803-3948dbc4c416';

        const response = await app.inject({ method: 'DELETE', url: `/api/v1/questions/${id}` });

        expect(mockQuestionService.deleteQuestion).toHaveBeenCalledWith(id);
        expect(response.statusCode).toBe(204);
        expect(response.body).toBe('');
    });
});

describe('US-005/CA-45 - Delete a question by an unknown id', () => {
    it('should reply 404 NOT_FOUND with the standard error body', async () => {
        mockQuestionService.deleteQuestion = vi.fn(() => {
            throw new NotFoundError();
        });

        const response = await app.inject({ method: 'DELETE', url: '/api/v1/questions/018e4f5a-0000-0000-0000-000000000000' });

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({
            status: 404,
            error: 'NOT_FOUND',
            message: 'The requested question was not found.'
        });
    });
});

describe('US-005/CA-46 - Delete a question by a malformed id', () => {
    it('should reply 400 INVALID_UUID with the standard error body without calling the service', async () => {
        const response = await app.inject({ method: 'DELETE', url: '/api/v1/questions/not-a-valid-uuid' });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_UUID',
            message: 'The provided ID is not a valid UUID.'
        });
        expect(mockQuestionService.deleteQuestion).not.toHaveBeenCalled();
    });
});

describe('US-005/CA-47 (decision #82) - The body and the content type of a question deletion are ignored', () => {
    const id = '019d92d2-e1f6-7d05-9803-3948dbc4c416';

    it.each(IGNORED_REQUEST_BODIES)('should delete the question and answer 204 with %s, and read nothing of it', async (_label, init) => {
        const response = await app.inject({ method: 'DELETE', url: `/api/v1/questions/${id}`, ...init });

        expect(response.statusCode).toBe(204);
        expect(mockQuestionService.deleteQuestion).toHaveBeenCalledExactlyOnceWith(id);
    });
});

describe('US-005/CA-47 (decision #107) - The body of a question deletion stays under the default limit of 1 MiB', () => {
    const id = '019d92d2-e1f6-7d05-9803-3948dbc4c416';
    const ONE_MIB = 1024 * 1024;

    it.each([
        ['1 MiB exactly', ONE_MIB, 204],
        ['1 MiB and one byte', ONE_MIB + 1, 413]
    ])('should answer %s with %s', async (_label, size, status) => {
        const response = await app.inject({ method: 'DELETE', url: `/api/v1/questions/${id}`, headers: { 'content-type': 'application/json' }, body: 'a'.repeat(size) });

        expect(response.statusCode).toBe(status);
        expect(mockQuestionService.deleteQuestion).toHaveBeenCalledTimes(status === 204 ? 1 : 0);
    });
});

describe('US-005/CA-43a and US-007/CA-19a - Update a question of the quiz of the active game', () => {
    it.each(['PUT', 'PATCH'] as const)('should reply 409 QUESTION_IN_GAME with the standard error body to a %s', async (method) => {
        const refuse = vi.fn(() => { throw new QuestionBeingPlayedError(); });
        mockQuestionService.updateQuestion = refuse;
        mockQuestionService.patchQuestion = refuse;

        const response = await app.inject({ method, url: '/api/v1/questions/019d92d2-e1f6-7d05-9803-3948dbc4c416', payload: { level: 4 } });

        expect(response.statusCode).toBe(409);
        expect(response.json()).toEqual({ status: 409, error: 'QUESTION_IN_GAME', message: 'Cannot update this question: it belongs to the quiz of an active game.' });
    });
});

describe('US-008/CA-43 and US-005/CA-44a - Delete a question that is in use', () => {
    it.each([
        { name: 'belongs to a quiz', error: new QuestionInQuizError(), code: 'QUESTION_IN_QUIZ', message: 'Cannot delete this question: it belongs to one or more quizzes.' },
        { name: 'was played in a game', error: new QuestionInGameError(), code: 'QUESTION_IN_GAME', message: 'Cannot delete this question: it was played in a game.' }
    ])('should reply 409 $code with the standard error body when the question $name', async ({ error, code, message }) => {
        mockQuestionService.deleteQuestion = vi.fn(() => {
            throw error;
        });

        const response = await app.inject({ method: 'DELETE', url: '/api/v1/questions/019d92d2-e1f6-7d05-9803-3948dbc4c416' });

        expect(response.statusCode).toBe(409);
        expect(response.json()).toEqual({ status: 409, error: code, message: message });
    });
});

describe('US-005/CA-26 - List a page of questions', () => {
    it('should ask the service for the requested page and limit as numbers and reply 200 with its pagination', async () => {
        const question = {
            id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', type: 'MCQ', theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a', title: 'Quelle est la capitale de la France ?',
            choices: ['Paris', 'Lyon', 'Marseille', 'Toulouse'], correct_answer: 'Paris', level: 1, time_limit: 30, points: 10,
            image_path: null, audio_path: null, created_at: '2026-09-26T09:00:00.000Z', last_updated_at: null
        } as Question;
        const pagination = { data: [question], page: 2, limit: 5, total: 12, total_pages: 3 };
        mockQuestionService.getAll = vi.fn().mockReturnValue(pagination);

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions?page=2&limit=5' });

        expect(mockQuestionService.getAll).toHaveBeenCalledWith(2, 5, expect.anything());
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(pagination);
    });
});

describe('US-005/CA-26 - List another page of questions', () => {
    it('should forward the requested page and limit whatever their values', async () => {
        const pagination = { data: [{ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416' } as Question], page: 3, limit: 10, total: 25, total_pages: 3 };
        mockQuestionService.getAll = vi.fn().mockReturnValue(pagination);

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions?page=3&limit=10' });

        expect(mockQuestionService.getAll).toHaveBeenCalledWith(3, 10, expect.anything());
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(pagination);
    });
});

describe('US-005/CA-28 - Default pagination parameters of the list of questions', () => {
    it('should ask the service for the page 1 and the limit 20 when none is given', async () => {
        const pagination = { data: [{ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416' } as Question], page: 1, limit: 20, total: 1, total_pages: 1 };
        mockQuestionService.getAll = vi.fn().mockReturnValue(pagination);

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions' });

        expect(mockQuestionService.getAll).toHaveBeenCalledWith(1, 20, expect.anything());
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(pagination);
    });
});

describe('US-005/CA-29 - Cap the limit of the list of questions', () => {
    it('should reject a limit above 100 with a 400 INVALID_PAGINATION response and not ask the service', async () => {
        mockQuestionService.getAll = vi.fn();

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions?limit=200' });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_PAGINATION',
            message: 'Invalid pagination parameters.'
        });
        expect(mockQuestionService.getAll).not.toHaveBeenCalled();
    });
});

describe('US-005/CA-29 - Accept the maximum limit of the list of questions', () => {
    it('should ask the service for a limit of exactly 100', async () => {
        const pagination = { data: [{ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416' } as Question], page: 1, limit: 100, total: 1, total_pages: 1 };
        mockQuestionService.getAll = vi.fn().mockReturnValue(pagination);

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions?limit=100' });

        expect(mockQuestionService.getAll).toHaveBeenCalledWith(1, 100, expect.anything());
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(pagination);
    });

    it('should reject a limit of 101 with a 400 INVALID_PAGINATION response and not ask the service', async () => {
        mockQuestionService.getAll = vi.fn();

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions?limit=101' });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_PAGINATION',
            message: 'Invalid pagination parameters.'
        });
        expect(mockQuestionService.getAll).not.toHaveBeenCalled();
    });
});

describe('US-005/CA-31 - List a page beyond the total of questions', () => {
    it('should ask the service for a very high page and reply 200 with its empty page', async () => {
        const pagination = { data: [], page: 9999, limit: 20, total: 12, total_pages: 1 };
        mockQuestionService.getAll = vi.fn().mockReturnValue(pagination);

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions?page=9999' });

        expect(mockQuestionService.getAll).toHaveBeenCalledWith(9999, 20, expect.anything());
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(pagination);
    });
});

describe('US-005/CA-32 - List the questions when none is stored', () => {
    it('should reply 200 with the empty pagination of the service', async () => {
        const pagination = { data: [], page: 1, limit: 20, total: 0, total_pages: 0 };
        mockQuestionService.getAll = vi.fn().mockReturnValue(pagination);

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions' });

        expect(mockQuestionService.getAll).toHaveBeenCalledWith(1, 20, expect.anything());
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ data: [], page: 1, limit: 20, total: 0, total_pages: 0 });
    });
});

describe('US-006/CA-1, CA-2 and CA-7 - Hand the filters of the query to the service', () => {
    it('should ask the service for the page with the theme_id and the type of the query', async () => {
        mockQuestionService.getAll = vi.fn().mockReturnValue({ data: [], page: 1, limit: 20, total: 0, total_pages: 0 });

        await app.inject({ method: 'GET', url: '/api/v1/questions?theme_id=018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a&type=MCQ' });

        expect(mockQuestionService.getAll).toHaveBeenCalledWith(1, 20, expect.objectContaining({ theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a', type: 'MCQ' }));
    });
});

describe('US-006/CA-8 and CA-9 - Translate the filter refused by the service', () => {
    it('should reply 400 INVALID_FILTER with the message of the catalogue', async () => {
        mockQuestionService.getAll = vi.fn(() => {
            throw new InvalidFilterError();
        });

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions?type=INVALID' });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'INVALID_FILTER', message: 'Invalid filter parameters.' });
    });
});

describe('US-005/CA-30 - The page of the list of questions is bounded by the largest safe integer', () => {
    const EMPTY_PAGE = { data: [], page: 9007199254740991, limit: 20, total: 0, total_pages: 0 };
    const REFUSAL = { status: 400, error: 'INVALID_PAGINATION', message: 'Invalid pagination parameters.' };

    it.each([
        { page: '9007199254740991', status: 200, body: EMPTY_PAGE, asked: [[9007199254740991, 20, expect.anything()]] },
        { page: '9007199254740992', status: 400, body: REFUSAL, asked: [] }
    ])('should answer $status to the page $page, the service asked only for a page within the bound', async ({ page, status, body, asked }) => {
        const getAll = vi.fn().mockReturnValue(EMPTY_PAGE);
        mockQuestionService.getAll = getAll;

        const response = await app.inject({ method: 'GET', url: `/api/v1/questions?page=${page}` });

        expect(response.statusCode).toBe(status);
        expect(response.json()).toEqual(body);
        expect(getAll.mock.calls).toEqual(asked);
    });
});

describe('US-005/CA-30 - Reject invalid pagination parameters of the list of questions', () => {
    it('should reject a limit of 0 with a 400 INVALID_PAGINATION response and not ask the service', async () => {
        mockQuestionService.getAll = vi.fn();

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions?limit=0' });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_PAGINATION',
            message: 'Invalid pagination parameters.'
        });
        expect(mockQuestionService.getAll).not.toHaveBeenCalled();
    });

    it('should reject a limit of A with a 400 INVALID_PAGINATION response and not ask the service', async () => {
        mockQuestionService.getAll = vi.fn();

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions?limit=A' });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_PAGINATION',
            message: 'Invalid pagination parameters.'
        });
        expect(mockQuestionService.getAll).not.toHaveBeenCalled();
    });

    it('should reject a limit of -3 with a 400 INVALID_PAGINATION response and not ask the service', async () => {
        mockQuestionService.getAll = vi.fn();

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions?limit=-3' });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_PAGINATION',
            message: 'Invalid pagination parameters.'
        });
        expect(mockQuestionService.getAll).not.toHaveBeenCalled();
    });

    it('should reject a limit written in scientific notation, such as 1e1, with a 400 INVALID_PAGINATION response and not ask the service', async () => {
        mockQuestionService.getAll = vi.fn();

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions?limit=1e1' });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_PAGINATION',
            message: 'Invalid pagination parameters.'
        });
        expect(mockQuestionService.getAll).not.toHaveBeenCalled();
    });

    it('should reject a limit with a leading zero, such as 007, with a 400 INVALID_PAGINATION response and not ask the service', async () => {
        mockQuestionService.getAll = vi.fn();

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions?limit=007' });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_PAGINATION',
            message: 'Invalid pagination parameters.'
        });
        expect(mockQuestionService.getAll).not.toHaveBeenCalled();
    });

    it('should reject a page of 0 with a 400 INVALID_PAGINATION response and not ask the service', async () => {
        mockQuestionService.getAll = vi.fn();

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions?page=0' });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_PAGINATION',
            message: 'Invalid pagination parameters.'
        });
        expect(mockQuestionService.getAll).not.toHaveBeenCalled();
    });

    it('should reject a page of A with a 400 INVALID_PAGINATION response and not ask the service', async () => {
        mockQuestionService.getAll = vi.fn();

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions?page=A' });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_PAGINATION',
            message: 'Invalid pagination parameters.'
        });
        expect(mockQuestionService.getAll).not.toHaveBeenCalled();
    });

    it('should reject a page written in scientific notation, such as 1e1, with a 400 INVALID_PAGINATION response and not ask the service', async () => {
        mockQuestionService.getAll = vi.fn();

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions?page=1e1' });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_PAGINATION',
            message: 'Invalid pagination parameters.'
        });
        expect(mockQuestionService.getAll).not.toHaveBeenCalled();
    });

    it('should reject a page with a leading zero, such as 007, with a 400 INVALID_PAGINATION response and not ask the service', async () => {
        mockQuestionService.getAll = vi.fn();

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions?page=007' });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_PAGINATION',
            message: 'Invalid pagination parameters.'
        });
        expect(mockQuestionService.getAll).not.toHaveBeenCalled();
    });

    it('should reject a limit with a decimal part, such as 1.5, with a 400 INVALID_PAGINATION response and not ask the service', async () => {
        mockQuestionService.getAll = vi.fn();

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions?limit=1.5' });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_PAGINATION',
            message: 'Invalid pagination parameters.'
        });
        expect(mockQuestionService.getAll).not.toHaveBeenCalled();
    });

    it('should reject a page with a decimal part, such as 1.5, with a 400 INVALID_PAGINATION response and not ask the service', async () => {
        mockQuestionService.getAll = vi.fn();

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions?page=1.5' });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_PAGINATION',
            message: 'Invalid pagination parameters.'
        });
        expect(mockQuestionService.getAll).not.toHaveBeenCalled();
    });

    it('should reject a page of -1 with a 400 INVALID_PAGINATION response and not ask the service', async () => {
        mockQuestionService.getAll = vi.fn();

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions?page=-1' });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_PAGINATION',
            message: 'Invalid pagination parameters.'
        });
        expect(mockQuestionService.getAll).not.toHaveBeenCalled();
    });
});

describe('US-005/CA-54 - Hide technical details of an unexpected error on GET /', () => {
    it('should translate an unexpected error into a 500 INTERNAL_SERVER_ERROR response without technical details', async () => {
        mockQuestionService.getAll = vi.fn(() => {
            throw new Error('SQLITE_BUSY: database is locked');
        });

        const response = await app.inject({ method: 'GET', url: '/api/v1/questions' });

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(INTERNAL_ERROR_BODY);
    });
});

function parseJson<T>(raw: string): T {
    return JSON.parse(raw) as T
}

describe('US-005/CA-33 - Update an MCQ question', () => {
    it('should ask the service to update the question with the body and reply 200 with the updated question', async () => {
        const id = '019d92d2-e1f6-7d05-9803-3948dbc4c416';
        const input = {
            type: 'MCQ',
            theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
            title: "Quelle est la capitale de l'Espagne ?",
            choices: ['Madrid', 'Rome', 'Vienne', 'Oslo'],
            correct_answer: 'Madrid',
            level: 4,
            time_limit: 45,
            points: 20
        };
        const updated = {
            ...input,
            id,
            image_path: null,
            audio_path: null,
            created_at: '2026-11-01T09:00:00.000Z',
            last_updated_at: '2026-11-07T21:00:00.000Z'
        };
        mockQuestionService.updateQuestion = vi.fn().mockReturnValue(updated);

        const response = await app.inject({
            method: 'PUT',
            url: `/api/v1/questions/${id}`,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input)
        });

        expect(mockQuestionService.updateQuestion).toHaveBeenCalledWith(id, input);
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(updated);
    });
});

describe('US-005/CA-34 - Update a SPEED question', () => {
    it('should ask the service to update the question with the body and reply 200 with the updated question', async () => {
        const id = '019d92d2-e1f6-7d05-9803-3948dbc4c417';
        const input = {
            type: 'SPEED',
            theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
            title: 'Quel est le plus grand océan du monde (mise à jour) ?',
            correct_answer: 'Pacifique',
            level: 3,
            time_limit: 20,
            points: 25
        };
        const updated = {
            ...input,
            id,
            image_path: null,
            audio_path: null,
            created_at: '2026-11-01T09:00:00.000Z',
            last_updated_at: '2026-11-08T12:00:00.000Z'
        };
        mockQuestionService.updateQuestion = vi.fn().mockReturnValue(updated);

        const response = await app.inject({
            method: 'PUT',
            url: `/api/v1/questions/${id}`,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input)
        });

        expect(mockQuestionService.updateQuestion).toHaveBeenCalledWith(id, input);
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(updated);
        expect(response.json()).not.toHaveProperty('choices');
    });

    it('should reply 400 VALIDATION_ERROR when the service refuses a SPEED body containing choices', async () => {
        mockQuestionService.updateQuestion = vi.fn(() => {
            throw new ValidationError('Question choices must be absent for a SPEED question.');
        });

        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/questions/019d92d2-e1f6-7d05-9803-3948dbc4c418',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'SPEED',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Quel est le plus grand océan du monde ?',
                choices: ['Pacifique', 'Atlantique', 'Indien', 'Arctique'],
                correct_answer: 'Pacifique',
                level: 3,
                time_limit: 20,
                points: 25
            })
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question choices must be absent for a SPEED question.'
        });
    });
});

describe('US-005/CA-40 - Update a question by an unknown id', () => {
    it('should reply 404 NOT_FOUND with the standard error body', async () => {
        mockQuestionService.updateQuestion = vi.fn(() => {
            throw new NotFoundError();
        });

        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/questions/018e4f5a-0000-0000-0000-000000000000',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'MCQ',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Question inexistante à modifier ?',
                choices: ['Oui', 'Non', 'Peut-être', 'Jamais'],
                correct_answer: 'Oui',
                level: 1,
                time_limit: 30,
                points: 10
            })
        });

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({
            status: 404,
            error: 'NOT_FOUND',
            message: 'The requested question was not found.'
        });
    });
});

describe('US-005/CA-38 - Update a question with a body id that differs from the url', () => {
    it('should reply 400 ID_MISMATCH with the standard error body and not update anything', async () => {
        mockQuestionService.updateQuestion = vi.fn();

        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/questions/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                id: '018e4f5a-0000-0000-0000-000000000001',
                type: 'MCQ',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Quelle est la capitale de la France ?',
                choices: ['Paris', 'Lyon', 'Marseille', 'Lille'],
                correct_answer: 'Paris',
                level: 2,
                time_limit: 15,
                points: 20
            })
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'ID_MISMATCH',
            message: 'The ID in the request body does not match the URL parameter.'
        });
        expect(mockQuestionService.updateQuestion).not.toHaveBeenCalled();
    });

    it('should reply 200 when the body id is the same as the url id', async () => {
        const updatedQuestion = { id: '019d92d2-e1f6-7d05-9803-3948dbc4c416' } as Question;
        mockQuestionService.updateQuestion = vi.fn().mockReturnValue(updatedQuestion);

        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/questions/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                id: '019d92d2-e1f6-7d05-9803-3948dbc4c416',
                type: 'MCQ',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Quelle est la capitale de la France ?',
                choices: ['Paris', 'Lyon', 'Marseille', 'Lille'],
                correct_answer: 'Paris',
                level: 2,
                time_limit: 15,
                points: 20
            })
        });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(updatedQuestion);
    });
});

describe('US-005/CA-38 - Update a question by a malformed url id', () => {
    it('should reply 400 INVALID_UUID with the standard error body without calling the service', async () => {
        mockQuestionService.updateQuestion = vi.fn();

        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/questions/not-a-valid-uuid',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'MCQ',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Quelle est la capitale de la France ?',
                choices: ['Paris', 'Lyon', 'Marseille', 'Lille'],
                correct_answer: 'Paris',
                level: 2,
                time_limit: 15,
                points: 20
            })
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_UUID',
            message: 'The provided ID is not a valid UUID.'
        });
        expect(mockQuestionService.updateQuestion).not.toHaveBeenCalled();
    });
});

describe('US-005/CA-38 - Report a malformed url id before comparing it with the body id', () => {
    it('should reply 400 INVALID_UUID and not ID_MISMATCH when the url id is malformed and the body id is a different valid UUID', async () => {
        mockQuestionService.updateQuestion = vi.fn();

        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/questions/not-a-valid-uuid',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                id: '018e4f5a-0000-0000-0000-000000000001',
                type: 'MCQ',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Quelle est la capitale de la France ?',
                choices: ['Paris', 'Lyon', 'Marseille', 'Lille'],
                correct_answer: 'Paris',
                level: 2,
                time_limit: 15,
                points: 20
            })
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_UUID',
            message: 'The provided ID is not a valid UUID.'
        });
        expect(mockQuestionService.updateQuestion).not.toHaveBeenCalled();
    });
});

describe('US-005/CA-38 - Update a question with a malformed body id', () => {
    const urlId = '019d92d2-e1f6-7d05-9803-3948dbc4c416';

    it.each([
        ['a string that is not a UUID', 'not-a-valid-uuid'],
        ['null', null],
        ['a number', 42],
        ['a boolean', true],
        ['an array holding the url id', [urlId]],
        ['an object', {}]
    ])('should reply 400 INVALID_UUID without calling the service when the body id is %s', async (_label, bodyId) => {
        mockQuestionService.updateQuestion = vi.fn();

        const response = await app.inject({
            method: 'PUT',
            url: `/api/v1/questions/${urlId}`,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                id: bodyId,
                type: 'MCQ',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Quelle est la capitale de la France ?',
                choices: ['Paris', 'Lyon', 'Marseille', 'Lille'],
                correct_answer: 'Paris',
                level: 2,
                time_limit: 15,
                points: 20
            })
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_UUID',
            message: 'The provided ID is not a valid UUID.'
        });
        expect(mockQuestionService.updateQuestion).not.toHaveBeenCalled();
    });
});

describe('US-005/CA-36 - Update a question with a type different from the stored one', () => {
    it('should reply 400 TYPE_CHANGE_NOT_ALLOWED with the standard error body', async () => {
        mockQuestionService.updateQuestion = vi.fn(() => {
            throw new TypeChangeNotAllowedError();
        });

        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/questions/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'SPEED',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Quelle est la capitale de la France ?',
                correct_answer: 'Paris',
                level: 1,
                time_limit: 30,
                points: 10
            })
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'TYPE_CHANGE_NOT_ALLOWED',
            message: 'The type of an existing question cannot be changed.'
        });
    });
});

describe('US-005/CA-42 - Update a question with a field outside the allowed ones', () => {
    it.each([
        [['image_path']],
        [['difficulty', 'hint']]
    ])('should reply 400 UNKNOWN_FIELDS naming %j with the standard error body', async (fields) => {
        mockQuestionService.updateQuestion = vi.fn(() => {
            throw new UnknownFieldsError(fields);
        });

        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/questions/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'MCQ',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Quelle est la capitale de la France ?',
                choices: ['Paris', 'Lyon', 'Marseille', 'Toulouse'],
                correct_answer: 'Paris',
                level: 1,
                time_limit: 30,
                points: 10,
                image_path: '/media/france'
            })
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'UNKNOWN_FIELDS',
            message: `Unknown field(s): ${fields.join(', ')}.`
        });
    });
});

describe('US-005/CA-43 - Update a question with a missing business field', () => {
    it('should reply 400 VALIDATION_ERROR naming the field with the standard error body', async () => {
        mockQuestionService.updateQuestion = vi.fn(() => {
            throw new ValidationError('Question title is required.');
        });

        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/questions/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'MCQ',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                choices: ['Paris', 'Lyon', 'Marseille', 'Toulouse'],
                correct_answer: 'Paris',
                level: 1,
                time_limit: 30,
                points: 10
            })
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question title is required.'
        });
        expect(mockQuestionService.updateQuestion).toHaveBeenCalledTimes(1);
    });
});

describe('US-005/CA-35 - Update a question with a body that breaks a validation rule of the creation', () => {
    it('should reply 400 VALIDATION_ERROR with the message of the rule and the standard error body', async () => {
        mockQuestionService.updateQuestion = vi.fn(() => {
            throw new ValidationError('Question title must be at least 10 characters long.');
        });

        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/questions/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'MCQ',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Trop cour',
                choices: ['Paris', 'Lyon', 'Marseille', 'Toulouse'],
                correct_answer: 'Paris',
                level: 1,
                time_limit: 30,
                points: 10
            })
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'VALIDATION_ERROR',
            message: 'Question title must be at least 10 characters long.'
        });
        expect(mockQuestionService.updateQuestion).toHaveBeenCalledTimes(1);
    });
});

describe('US-005/CA-39 - Update a question with the title of another question', () => {
    it('should reply 409 QUESTION_ALREADY_EXISTS with the standard error body', async () => {
        mockQuestionService.updateQuestion = vi.fn(() => {
            throw new ConflictError();
        });

        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/questions/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'MCQ',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Quelle est la capitale de la France ?',
                choices: ['Paris', 'Lyon', 'Marseille', 'Toulouse'],
                correct_answer: 'Paris',
                level: 1,
                time_limit: 30,
                points: 10
            })
        });

        expect(response.statusCode).toBe(409);
        expect(response.json()).toEqual({
            status: 409,
            error: 'QUESTION_ALREADY_EXISTS',
            message: 'A question with this title already exists.'
        });
    });
});

describe('US-005/CA-20 and CA-41 - Write a question with a content type that is not JSON', () => {
    const unsupportedMediaType = { code: 'FST_ERR_CTP_INVALID_MEDIA_TYPE', error: 'Unsupported Media Type', message: 'Unsupported Media Type', statusCode: 415 };
    const validBody = JSON.stringify({
        type: 'MCQ',
        theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
        title: 'Quelle est la capitale de la France ?',
        choices: ['Paris', 'Lyon', 'Marseille', 'Toulouse'],
        correct_answer: 'Paris',
        level: 1,
        time_limit: 30,
        points: 10
    });

    it.each([
        ['a plain text body', 'text/plain'],
        ['an XML body', 'application/xml']
    ])('should reply 415 and not create the question for %s', async (_label, contentType) => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': contentType },
            body: validBody
        });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(unsupportedMediaType);
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });

    it.each([
        ['a plain text body', 'text/plain'],
        ['an XML body', 'application/xml']
    ])('should reply 415 and not update the question for %s', async (_label, contentType) => {
        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/questions/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'Content-Type': contentType },
            body: validBody
        });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(unsupportedMediaType);
        expect(mockQuestionService.updateQuestion).not.toHaveBeenCalled();
    });
});

describe('US-005/CA-20 and CA-41 - A question write without content-type is refused with 415 (decisions #82 and #11)', () => {
    const unsupportedMediaType = { code: 'FST_ERR_CTP_INVALID_MEDIA_TYPE', error: 'Unsupported Media Type', message: 'Unsupported Media Type', statusCode: 415 };
    const questionId = '019d92d2-e1f6-7d05-9803-3948dbc4c416';
    const validBody = JSON.stringify({
        type: 'SPEED',
        theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
        title: 'Quel est le plus grand océan du monde ?',
        correct_answer: 'Pacifique',
        level: 3,
        time_limit: 20,
        points: 25
    });
    const writes = [
        ['POST', '/api/v1/questions'],
        ['PUT', `/api/v1/questions/${questionId}`],
        ['PATCH', `/api/v1/questions/${questionId}`]
    ] as const;

    it.each(writes)('should reply the native 415 to a %s %s without content-type and without body', async (method, url) => {
        const response = await app.inject({ method, url });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(unsupportedMediaType);
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
        expect(mockQuestionService.updateQuestion).not.toHaveBeenCalled();
    });

    it.each(writes)('should reply the native 415 to a %s %s without content-type and with a body', async (method, url) => {
        const response = await app.inject({ method, url, payload: validBody });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(unsupportedMediaType);
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
        expect(mockQuestionService.updateQuestion).not.toHaveBeenCalled();
    });

    it.each(writes)('should reply the native 415 to a %s %s with an empty content-type and without body', async (method, url) => {
        const response = await app.inject({ method, url, headers: { 'content-type': '' } });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(unsupportedMediaType);
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
        expect(mockQuestionService.updateQuestion).not.toHaveBeenCalled();
    });

    it.each(writes)('should reply the native 415 to a %s %s with an empty content-type and with a body', async (method, url) => {
        const response = await app.inject({ method, url, headers: { 'content-type': '' }, payload: validBody });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(unsupportedMediaType);
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
        expect(mockQuestionService.updateQuestion).not.toHaveBeenCalled();
    });

    it('should judge the content type of a PUT before its malformed path id', async () => {
        const response = await app.inject({ method: 'PUT', url: '/api/v1/questions/not-a-uuid' });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(unsupportedMediaType);
    });
});

describe('US-005/CA-20 and CA-41 - A question write with a charset other than utf-8 is refused with 415 (decision #89)', () => {
    const unsupportedMediaType = { code: 'FST_ERR_CTP_INVALID_MEDIA_TYPE', error: 'Unsupported Media Type', message: 'Unsupported Media Type', statusCode: 415 };
    const questionId = '019d92d2-e1f6-7d05-9803-3948dbc4c416';
    const body = {
        type: 'SPEED',
        theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
        title: 'Quel est le plus grand océan du monde ?',
        correct_answer: 'Pacifique',
        level: 3,
        time_limit: 20,
        points: 25
    };
    const writes = [
        ['POST', '/api/v1/questions'],
        ['PUT', `/api/v1/questions/${questionId}`],
        ['PATCH', `/api/v1/questions/${questionId}`]
    ] as const;
    const refusedContentTypes = [
        'application/json; charset=iso-8859-1',
        'application/json; charset=latin1',
        'application/json; charset=utf-16',
        'Application/JSON; CHARSET=ISO-8859-1',
        'application/json; foo=bar; charset=latin1'
    ];
    const acceptedContentTypes = [
        'application/json',
        'application/json; charset=utf-8',
        'application/json; charset=UTF-8',
        'APPLICATION/JSON; CHARSET=UTF-8',
        'application/json; charset="utf-8"',
        'Application/JSON',
        'application/json; foo=bar',
        'application/json; foo=bar; charset=utf-8'
    ];
    const send = (method: 'POST' | 'PUT' | 'PATCH', url: string, contentType: string, payload: string = JSON.stringify(body)) =>
        app.inject({ method, url, headers: { 'content-type': contentType }, payload });

    describe.each(writes)('%s %s', (method, url) => {
        it.each(refusedContentTypes)('should reply the native 415 to the content type %s', async (contentType) => {
            const response = await send(method, url, contentType);

            expect(response.statusCode).toBe(415);
            expect(response.json()).toEqual(unsupportedMediaType);
            expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
            expect(mockQuestionService.updateQuestion).not.toHaveBeenCalled();
        });

        it.each(acceptedContentTypes)('should accept the content type %s', async (contentType) => {
            const response = await send(method, url, contentType);

            expect(response.statusCode).toBe(method === 'POST' ? 201 : 200);
        });

        it('should judge the charset before the JSON of the body', async () => {
            const response = await send(method, url, 'application/json; charset=latin1', '{bad');

            expect(response.statusCode).toBe(415);
            expect(response.json()).toEqual(unsupportedMediaType);
        });

        it('should judge the charset before the body object, the unknown fields and the missing fields', async () => {
            const notAnObject = await send(method, url, 'application/json; charset=latin1', '[]');
            const unknownField = await send(method, url, 'application/json; charset=latin1', JSON.stringify({ ...body, extra: 1 }));
            const missingField = await send(method, url, 'application/json; charset=latin1', '{}');

            expect([notAnObject.statusCode, unknownField.statusCode, missingField.statusCode]).toEqual([415, 415, 415]);
        });

        it('should judge the charset before the conflict and the not found question raised by the service', async () => {
            mockQuestionService.createQuestion = vi.fn(() => { throw new ConflictError(); });
            mockQuestionService.updateQuestion = vi.fn(() => { throw new NotFoundError('missing'); });

            const response = await send(method, url, 'application/json; charset=latin1');

            expect(response.statusCode).toBe(415);
        });
    });

    it('should judge the charset of a PUT before its malformed path id and the mismatch of its body id', async () => {
        const malformedPathId = await send('PUT', '/api/v1/questions/not-a-uuid', 'application/json; charset=latin1');
        const mismatch = await send('PUT', `/api/v1/questions/${questionId}`, 'application/json; charset=latin1', JSON.stringify({ ...body, id: '019d92d2-e1f6-7d05-9803-3948dbc4c418' }));

        expect([malformedPathId.statusCode, mismatch.statusCode]).toEqual([415, 415]);
    });

    it.each([
        ['GET', `/api/v1/questions/${questionId}`, 200],
        ['GET', '/api/v1/questions', 200],
        ['DELETE', `/api/v1/questions/${questionId}`, 204]
    ] as const)('should still ignore the content type of a %s %s with charset=latin1', async (method, url, status) => {
        mockQuestionService.getQuestionById = vi.fn().mockReturnValue({ id: questionId });
        mockQuestionService.getAll = vi.fn().mockReturnValue({ data: [], page: 1, limit: 20, total: 0, total_pages: 0 });

        const response = await app.inject({ method, url, headers: { 'content-type': 'application/json; charset=latin1' } });

        expect(response.statusCode).toBe(status);
    });

    it.each([
        ['GET', `/api/v1/questions/${questionId}`, 200],
        ['GET', '/api/v1/questions', 200]
    ] as const)('should still ignore an empty content type on a %s %s', async (method, url, status) => {
        mockQuestionService.getQuestionById = vi.fn().mockReturnValue({ id: questionId });
        mockQuestionService.getAll = vi.fn().mockReturnValue({ data: [], page: 1, limit: 20, total: 0, total_pages: 0 });

        const response = await app.inject({ method, url, headers: { 'content-type': '' } });

        expect(response.statusCode).toBe(status);
    });
});

describe('US-005/CA-20, CA-41 and CA-50 to CA-52 - The content type is judged after the authentication and the role (decisions #82, #89 and #102)', () => {
    const questionId = '019d92d2-e1f6-7d05-9803-3948dbc4c416';
    const writes = [
        ['POST', '/api/v1/questions'],
        ['PUT', `/api/v1/questions/${questionId}`],
        ['PATCH', `/api/v1/questions/${questionId}`]
    ] as const;
    beforeEach(() => {
        app = Fastify();
        app.register(questionRoute, { questionService: mockQuestionService, mediaService: { upload: vi.fn(), remove: vi.fn() }, uuidValidator: new UuidFormatValidator(), tokenValidator: mockTokenValidator, tokenDecoder: mockTokenDecoder, middleware: authenticationMiddleware });
    });

    it.each(writes)('should keep the 401 of a %s %s without token and without content type', async (method, url) => {
        vi.mocked(mockTokenValidator.validateToken).mockReturnValue(false);

        const response = await app.inject({ method, url });

        expect(response.statusCode).toBe(401);
    });

    it.each(writes)('should keep the 401 of a %s %s without token and with charset=latin1', async (method, url) => {
        vi.mocked(mockTokenValidator.validateToken).mockReturnValue(false);

        const response = await app.inject({ method, url, headers: { 'content-type': 'application/json; charset=latin1' }, payload: '{}' });

        expect(response.statusCode).toBe(401);
    });

    it.each(writes)('should keep the 403 of a %s %s from a non admin without content type', async (method, url) => {
        vi.mocked(mockTokenValidator.validateToken).mockReturnValue(true);
        vi.mocked(mockTokenDecoder.decode).mockReturnValue({ role: UserRole.PLAYER });

        const response = await app.inject({ method, url, headers: { authorization: 'Bearer player' } });

        expect(response.statusCode).toBe(403);
    });

    it.each(writes)('should keep the 403 of a %s %s from a non admin with charset=latin1', async (method, url) => {
        vi.mocked(mockTokenValidator.validateToken).mockReturnValue(true);
        vi.mocked(mockTokenDecoder.decode).mockReturnValue({ role: UserRole.PLAYER });

        const response = await app.inject({ method, url, headers: { authorization: 'Bearer player', 'content-type': 'application/json; charset=latin1' }, payload: '{}' });

        expect(response.statusCode).toBe(403);
    });

    it.each(writes)('should answer the 415 of a %s %s from an admin without content type', async (method, url) => {
        vi.mocked(mockTokenValidator.validateToken).mockReturnValue(true);
        vi.mocked(mockTokenDecoder.decode).mockReturnValue({ role: UserRole.ADMIN });

        const response = await app.inject({ method, url, headers: { authorization: 'Bearer admin' } });

        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual({ code: 'FST_ERR_CTP_INVALID_MEDIA_TYPE', error: 'Unsupported Media Type', message: 'Unsupported Media Type', statusCode: 415 });
    });
});

describe('US-005/CA-35 - Translate the malformed theme_id refused by the service', () => {
    const invalidUuidBody = {
        status: 400,
        error: 'INVALID_UUID',
        message: 'The provided ID is not a valid UUID.'
    };
    const body = {
        type: 'SPEED',
        theme_id: 'not-a-valid-uuid',
        title: 'Quel est le plus grand océan du monde ?',
        correct_answer: 'Pacifique',
        level: 3,
        time_limit: 20,
        points: 25
    };

    it('should reply 400 INVALID_UUID to a PUT when the service refuses its theme_id', async () => {
        mockQuestionService.updateQuestion = vi.fn(() => {
            throw new InvalidUuidError();
        });

        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/questions/019d92d2-e1f6-7d05-9803-3948dbc4c418',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidUuidBody);
    });

    it('should reply 400 INVALID_UUID to a POST when the service refuses its theme_id', async () => {
        mockQuestionService.createQuestion = vi.fn(() => {
            throw new InvalidUuidError();
        });

        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            payload: { ...body, theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a' } // bien formé pour la route : seul le service peut le refuser
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidUuidBody);
    });
});

describe('US-005/CA-35 - Reject an update referencing a non-existent theme', () => {
    it('should translate an InvalidThemeError into a 400 INVALID_THEME response', async () => {
        mockQuestionService.updateQuestion = vi.fn(() => {
            throw new InvalidThemeError();
        });

        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/questions/019d92d2-e1f6-7d05-9803-3948dbc4c418',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'SPEED',
                theme_id: '018e4f5a-0000-0000-0000-000000000000',
                title: 'Quel est le plus grand océan du monde ?',
                correct_answer: 'Pacifique',
                level: 3,
                time_limit: 20,
                points: 25
            })
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_THEME',
            message: 'The provided theme_id does not reference an existing theme.'
        });
    });
});

describe('US-005/CA-54 - Hide technical details of an unexpected error on PUT /:id', () => {
    it('should translate an unexpected error into a 500 INTERNAL_SERVER_ERROR response without technical details', async () => {
        mockQuestionService.updateQuestion = vi.fn(() => {
            throw new Error('SQLITE_BUSY: database is locked');
        });

        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/questions/019d92d2-e1f6-7d05-9803-3948dbc4c418',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'SPEED',
                theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
                title: 'Quel est le plus grand océan du monde ?',
                correct_answer: 'Pacifique',
                level: 3,
                time_limit: 20,
                points: 25
            })
        });

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(INTERNAL_ERROR_BODY);
    });
});

describe('US-005/CA-54 - Hide technical details of an unexpected error on DELETE /:id', () => {
    it('should translate an unexpected error into a 500 INTERNAL_SERVER_ERROR response without technical details', async () => {
        mockQuestionService.deleteQuestion = vi.fn(() => {
            throw new Error('SQLITE_BUSY: database is locked');
        });

        const response = await app.inject({ method: 'DELETE', url: '/api/v1/questions/019d92d2-e1f6-7d05-9803-3948dbc4c416' });

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(INTERNAL_ERROR_BODY);
    });
});

describe('US-005/CA-1 and CA-2 - Several mistyped fields are signalled one at a time, the correct_answer first, then the choices, then the title (decisions #10 and #25)', () => {
    const mcqBody = {
        type: 'MCQ',
        theme_id: '018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a',
        title: 'Quelle est la capitale de la France ?',
        choices: ['Paris', 'Lyon', 'Marseille', 'Toulouse'],
        correct_answer: 'Paris',
        level: 1,
        time_limit: 30,
        points: 10
    };

    it.each([
        ['a correct_answer and a title', { correct_answer: 1, title: 2 }, 'Question correct_answer must be a string.'],
        ['a correct_answer and choices that are not an array', { correct_answer: 1, choices: 'Paris' }, 'Question correct_answer must be a string.'],
        ['a correct_answer and choices holding a number', { correct_answer: 1, choices: [1, 'Lyon', 'Marseille', 'Toulouse'] }, 'Question correct_answer must be a string.'],
        ['choices holding a number and a title', { choices: [1, 'Lyon', 'Marseille', 'Toulouse'], title: 2 }, 'Question choices must contain only strings.'],
        ['choices that are not an array and a title', { choices: 'Paris', title: 2 }, 'Question choices must be an array.'],
    ])('should signal only the first of %s', async (_label, wrong, message) => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/questions',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...mcqBody, ...wrong })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'VALIDATION_ERROR', message });
        expect(mockQuestionService.createQuestion).not.toHaveBeenCalled();
    });
});

describe('US-007 - PATCH /api/v1/questions/:id updates the fields of a question that the body holds', () => {
    const questionId = '019d92d2-e1f6-7d05-9803-3948dbc4c416';
    const url = `/api/v1/questions/${questionId}`;
    const patched = { id: questionId, type: 'SPEED', title: 'Quel est le plus grand océan du monde ?', level: 4, last_updated_at: '2026-04-08T13:32:00.000Z' };
    const patch = (payload: string, headers: Record<string, string> = { 'content-type': 'application/json' }, target = url) => app.inject({ method: 'PATCH', url: target, headers, payload });
    const errorBody = (status: number, error: string, message: string) => ({ status, error, message });

    it('CA-1: should reply 200 with the question that the service answers, given the id and the fields of the body', async () => {
        mockQuestionService.patchQuestion = vi.fn().mockReturnValue(patched);

        const response = await patch(JSON.stringify({ level: 4 }));

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(patched);
        expect(mockQuestionService.patchQuestion).toHaveBeenCalledWith(questionId, { level: 4 });
    });

    it('CA-19: should hand an empty body to the service as it is', async () => {
        mockQuestionService.patchQuestion = vi.fn().mockReturnValue(patched);

        const response = await patch('{}');

        expect(response.statusCode).toBe(200);
        expect(mockQuestionService.patchQuestion).toHaveBeenCalledWith(questionId, {});
    });

    it('CA-3: should hand a null field to the service, which refuses it', async () => {
        await patch(JSON.stringify({ title: null, id: 'other' }));

        expect(mockQuestionService.patchQuestion).toHaveBeenCalledWith(questionId, { title: null, id: 'other' });
    });

    it.each([
        ['CA-17: an unknown question', new NotFoundError(), 404, 'NOT_FOUND', 'The requested question was not found.'],
        ['CA-3: a field the service refuses', new ValidationError('Question title must not be null.'), 400, 'VALIDATION_ERROR', 'Question title must not be null.'],
        ['CA-5: a type', new TypeChangeNotAllowedError(), 400, 'TYPE_CHANGE_NOT_ALLOWED', 'The type of an existing question cannot be changed.'],
        ['CA-6: an unknown field', new UnknownFieldsError(['id', 'image_path']), 400, 'UNKNOWN_FIELDS', 'Unknown field(s): id, image_path.'],
        ['CA-8: a theme of no theme', new InvalidThemeError(), 400, 'INVALID_THEME', 'The provided theme_id does not reference an existing theme.'],
        ['a malformed theme_id', new InvalidUuidError(), 400, 'INVALID_UUID', 'The provided ID is not a valid UUID.'],
        ['the title of another question', new ConflictError(), 409, 'QUESTION_ALREADY_EXISTS', 'A question with this title already exists.']
    ])('should reply the standard error body for %s', async (_case, error, status, code, message) => {
        mockQuestionService.patchQuestion = vi.fn(() => { throw error; });

        const response = await patch('{"level":4}');

        expect(response.statusCode).toBe(status);
        expect(response.json()).toEqual(errorBody(status, code, message));
    });

    it('CA-24: should hide the technical details of an unexpected error behind a 500', async () => {
        mockQuestionService.patchQuestion = vi.fn(() => { throw new Error('SQLITE_BUSY: database is locked'); });

        const response = await patch('{"level":4}');

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(INTERNAL_ERROR_BODY);
    });

    it('should reply 400 INVALID_UUID to a malformed id in the path, without asking the service', async () => {
        const response = await patch('{"level":4}', undefined, '/api/v1/questions/not-a-uuid');

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(errorBody(400, 'INVALID_UUID', 'The provided ID is not a valid UUID.'));
        expect(mockQuestionService.patchQuestion).not.toHaveBeenCalled();
    });

    it.each([['an array', '[]'], ['a string', '"level"'], ['a number', '4'], ['null', 'null']])('should reply 400 INVALID_BODY to a body that is %s, without asking the service', async (_case, payload) => {
        const response = await patch(payload);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(errorBody(400, 'INVALID_BODY', 'Request body must be a JSON object.'));
        expect(mockQuestionService.patchQuestion).not.toHaveBeenCalled();
    });

    it('should judge the path id before the body', async () => {
        const response = await patch('[]', undefined, '/api/v1/questions/not-a-uuid');

        expect(response.json()).toMatchObject({ error: 'INVALID_UUID' });
    });

    it('CA-18: should judge the content type before the path id and the body', async () => {
        const response = await patch('[]', { 'content-type': 'text/plain' }, '/api/v1/questions/not-a-uuid');

        expect(response.statusCode).toBe(415);
        expect(response.json()).toMatchObject({ code: 'FST_ERR_CTP_INVALID_MEDIA_TYPE' });
        expect(mockQuestionService.patchQuestion).not.toHaveBeenCalled();
    });

    it('should not judge the id of the body: the service refuses it as an unknown field', async () => {
        await patch(JSON.stringify({ id: '019d92d2-e1f6-7d05-9803-3948dbc4c418' }));

        expect(mockQuestionService.patchQuestion).toHaveBeenCalledWith(questionId, { id: '019d92d2-e1f6-7d05-9803-3948dbc4c418' });
    });
});
