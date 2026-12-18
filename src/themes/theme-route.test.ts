import Fastify, { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Theme } from './theme.interface';
import { ThemeService } from './theme-service.interface';
import themeRoute from './theme-route';
import { ValidationError } from './validation-error';
import { ConflictError } from './conflict-error';
import { UuidValidator } from '../common/uuid-validator.interface';
import { Pagination } from '../common/pagination.interface';
import { NotFoundError } from '../common/not-found-error';
import { ThemeHasQuestionsError } from './theme-has-questions-error';
import { ProtectionMiddleware } from '../authentication/protection-middleware.interface';
import { TokenValidator } from '../authentication/token-validator.interface';
import authenticationMiddleware from '../authentication/authentication-middleware';
import { TokenDecoder } from '../authentication/token-decoder.interface';
import { UserRole } from '../users/user-role';

const anyString: unknown = expect.any(String);
const sqliteBusyError: unknown = expect.objectContaining({ message: 'SQLITE_BUSY: database is locked' });

let app: FastifyInstance;
let mockThemeService: ThemeService;
let mockUuidValidator: UuidValidator;
let mockTokenValidator: TokenValidator;
let mockTokenDecoder: TokenDecoder;
let mockMiddleware: ProtectionMiddleware;
beforeEach(() => {
    mockThemeService = {
        createTheme: vi.fn().mockReturnValue({ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'Culture générale', created_at: new Date().toISOString(), last_updated_at: null }),
        updateTheme: vi.fn().mockReturnValue({ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'Culture générale 2', created_at: new Date().toISOString(), last_updated_at: new Date().toISOString() }),
        deleteTheme: vi.fn(),
        getById: vi.fn().mockReturnValue({ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'Culture générale', created_at: new Date().toISOString(), last_updated_at: null }),
        getAll: vi.fn().mockReturnValue({
            data: [{
                id: "019d9aa3-bfb7-7eaf-af2a-739ed8e0a2a6",
                name: "First Theme",
                created_at: "2026-04-17T10:56:00Z",
                last_updated_at: null
            },
            {
                id: "019d9aa8-4660-77f7-8766-2d26115ee22f",
                name: "Second Theme",
                created_at: "2026-04-17T10:57:00Z",
                last_updated_at: null
            },
            {
                id: "019d9aa9-265f-7a16-b11b-6dcf9f1a4df1",
                name: "Third Theme",
                created_at: "2026-04-17T10:58:00Z",
                last_updated_at: "2026-04-17T10:59:00Z"
            }],
            limit: 3,
            page: 1,
            total: 6,
            total_pages: 2
        })
    };
    mockUuidValidator = {
        validate: vi.fn().mockReturnValue(true)
    };
    mockTokenValidator = {
        validateToken: vi.fn().mockReturnValue(true),
        inspectToken: vi.fn()
    };
    mockTokenDecoder = {
        decode: vi.fn().mockReturnValue({ role: UserRole.ADMIN })
    };
    mockMiddleware = async () => { };
    app = Fastify();
    app.register(themeRoute, { themeService: mockThemeService, uuidValidator: mockUuidValidator, tokenValidator: mockTokenValidator, tokenDecoder: mockTokenDecoder, middleware: mockMiddleware });
});

describe('US-004/CA-01 - Create Theme', () => {
    it('should create a new theme successfully', async () => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/themes',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Culture générale' })
        });
        expect(response.statusCode).toBe(201);
        expect(response.json()).toEqual({ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'Culture générale', created_at: anyString, last_updated_at: null });
        expect(mockThemeService.createTheme).toHaveBeenCalledWith('Culture générale');
    });
});

describe('US-004/CA-03 - Create Theme with invalid name', () => {
    it('should return a validation error for invalid theme name', async () => {
        mockThemeService.createTheme = vi.fn().mockImplementation(() => { throw new ValidationError('Theme name is invalid.'); });
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/themes',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Invalid@Name!' })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'VALIDATION_ERROR', message: 'Theme name is invalid.' });
        expect(mockThemeService.createTheme).toHaveBeenCalledWith('Invalid@Name!');
    });
});

describe('US-004/CA-04 - Create Theme with existing name', () => {
    it('should return a conflict error for existing theme name', async () => {
        mockThemeService.createTheme = vi.fn().mockImplementation(() => { throw new ConflictError(); });
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/themes',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: 'Culture générale' })
        });
        expect(response.statusCode).toBe(409);
        expect(response.json()).toEqual({ status: 409, error: 'THEME_ALREADY_EXISTS', message: 'A theme with this name already exists.' });
        expect(mockThemeService.createTheme).toHaveBeenCalledWith('Culture générale');
    });
});

describe("US-004/CA-07 - Unknown fields", () => {
    it("should return an error 400 with a mispelled property", async () => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/themes',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: 'Histoire', nem: 'Histoire' })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'UNKNOWN_FIELDS', message: 'Unknown field(s): nem.' });
        expect(mockThemeService.createTheme).not.toHaveBeenCalled();
    });
    it("should return an error 400 with an unknown property", async () => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/themes',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: 'Histoire', color: 'Red' })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'UNKNOWN_FIELDS', message: 'Unknown field(s): color.' });
        expect(mockThemeService.createTheme).not.toHaveBeenCalled();
    });
    it("should list every unknown property in the message", async () => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/themes',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: 'Histoire', color: 'Red', size: 3 })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'UNKNOWN_FIELDS', message: 'Unknown field(s): color, size.' });
        expect(mockThemeService.createTheme).not.toHaveBeenCalled();
    });
});

const postTheme = (payload: string) => app.inject({ method: 'POST', url: '/api/v1/themes', headers: { 'content-type': 'application/json' }, payload });

describe("US-004/rank 4 - A creation body that is not a JSON object is refused with INVALID_BODY (decision #101)", () => {
    it.each(['null', '[]', '["Culture"]', '"Culture"', '42', 'true'])("should answer 400 INVALID_BODY for %s without calling the service", async (payload) => {
        const response = await postTheme(payload);
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'INVALID_BODY', message: 'Request body must be a JSON object.' });
        expect(mockThemeService.createTheme).not.toHaveBeenCalled();
    });
});

describe("US-004/CA-03 - A mistyped name is refused on creation (decision #101)", () => {
    it.each(['42', 'true', '["Culture"]', '{"first":"Culture"}', '0', 'false', '[]'])("should answer 400 VALIDATION_ERROR for a name written %s without calling the service", async (name) => {
        const response = await postTheme(`{"name":${name}}`);
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'VALIDATION_ERROR', message: 'Theme name must be a string.' });
        expect(mockThemeService.createTheme).not.toHaveBeenCalled();
    });
    it("should judge a mistyped name before an unknown field", async () => {
        const response = await postTheme(JSON.stringify({ name: 42, extra: true }));
        expect(response.json()).toEqual({ status: 400, error: 'VALIDATION_ERROR', message: 'Theme name must be a string.' });
    });
});

describe("US-004/CA-03 - A missing or null name is refused on creation (decision #101)", () => {
    it.each(['{}', '{"name":null}'])("should answer 400 VALIDATION_ERROR for %s without calling the service", async (payload) => {
        const response = await postTheme(payload);
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'VALIDATION_ERROR', message: 'Theme name is required.' });
        expect(mockThemeService.createTheme).not.toHaveBeenCalled();
    });
    it("should judge a missing name before an unknown field", async () => {
        const response = await postTheme(JSON.stringify({ nem: 'Culture' }));
        expect(response.json()).toEqual({ status: 400, error: 'VALIDATION_ERROR', message: 'Theme name is required.' });
    });
    it("should judge a null name before an unknown field", async () => {
        const response = await postTheme(JSON.stringify({ name: null, extra: true }));
        expect(response.json()).toEqual({ status: 400, error: 'VALIDATION_ERROR', message: 'Theme name is required.' });
    });
});

describe("US-004/CA-07 - An unknown field is judged after the name and before its form on creation (decision #101)", () => {
    it("should answer UNKNOWN_FIELDS for a name of invalid form next to an unknown field, without calling the service", async () => {
        const response = await postTheme(JSON.stringify({ name: 'm', extra: true }));
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'UNKNOWN_FIELDS', message: 'Unknown field(s): extra.' });
        expect(mockThemeService.createTheme).not.toHaveBeenCalled();
    });
});

describe("US-004/CA-08 - Wrong content-type", () => {
    it("should return a 415 error code", async () => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/themes',
            headers: { 'content-type': 'application/xml' },
            body: JSON.stringify({ name: 'Histoire' })
        });
        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual({ code: 'FST_ERR_CTP_INVALID_MEDIA_TYPE', error: 'Unsupported Media Type', message: 'Unsupported Media Type', statusCode: 415 });
        expect(mockThemeService.createTheme).not.toHaveBeenCalled();
    });
    it("should return a 415 error code for a plain text body", async () => {
        const response = await app.inject({
            method: 'POST',
            url: '/api/v1/themes',
            headers: { 'content-type': 'text/plain' },
            body: JSON.stringify({ name: 'Histoire' })
        });
        expect(response.statusCode).toBe(415);
        expect(mockThemeService.createTheme).not.toHaveBeenCalled();
    });
});

const unsupportedMediaType = { code: 'FST_ERR_CTP_INVALID_MEDIA_TYPE', error: 'Unsupported Media Type', message: 'Unsupported Media Type', statusCode: 415 };
const writeThemeId = '019d92d2-e1f6-7d05-9803-3948dbc4c416';

describe("US-004/CA-08 and CA-26 - A write without content-type and without body is refused with 415 (decisions #82 and #11)", () => {
    const writes = [
        ['POST', '/api/v1/themes'],
        ['PUT', `/api/v1/themes/${writeThemeId}`]
    ] as const;
    it.each(writes)("answers the native 415 to a %s %s without content-type and without body", async (method, url) => {
        const response = await app.inject({ method, url });
        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(unsupportedMediaType);
        expect(mockThemeService.createTheme).not.toHaveBeenCalled();
        expect(mockThemeService.updateTheme).not.toHaveBeenCalled();
    });
    it("judges the content type of a PUT before its malformed path id", async () => {
        vi.mocked(mockUuidValidator.validate).mockReturnValue(false);
        const response = await app.inject({ method: 'PUT', url: '/api/v1/themes/not-a-uuid' });
        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(unsupportedMediaType);
    });
});

describe("US-004/CA-08 and CA-26 - A charset other than utf-8 is refused with 415 (decision #89)", () => {
    const writes = [
        ['POST', '/api/v1/themes'],
        ['PUT', `/api/v1/themes/${writeThemeId}`]
    ] as const;
    const refusedContentTypes = [
        'application/json; charset=latin1',
        'application/json; charset=utf-16',
        'Application/JSON; CHARSET=ISO-8859-1',
        'application/json; foo=bar; charset=latin1'
    ];
    const acceptedContentTypes = [
        'application/json; charset=utf-8',
        'application/json; charset=UTF-8',
        'APPLICATION/JSON; CHARSET=UTF-8',
        'application/json; charset="utf-8"',
        'Application/JSON',
        'application/json; foo=bar',
        'application/json; foo=bar; charset=utf-8'
    ];
    const send = (method: 'POST' | 'PUT', url: string, contentType: string, payload = JSON.stringify({ name: 'Musique' })) =>
        app.inject({ method, url, headers: { 'content-type': contentType }, payload });
    describe.each(writes)("%s %s", (method, url) => {
        it.each(refusedContentTypes)("answers the native 415 to the content type %s", async (contentType) => {
            const response = await send(method, url, contentType);
            expect(response.statusCode).toBe(415);
            expect(response.json()).toEqual(unsupportedMediaType);
            expect(mockThemeService.createTheme).not.toHaveBeenCalled();
            expect(mockThemeService.updateTheme).not.toHaveBeenCalled();
        });
        it.each(acceptedContentTypes)("accepts the content type %s", async (contentType) => {
            const response = await send(method, url, contentType);
            expect(response.statusCode).toBe(method === 'POST' ? 201 : 200);
        });
        it("judges the charset before the JSON of the body", async () => {
            const response = await send(method, url, 'application/json; charset=latin1', '{bad');
            expect(response.statusCode).toBe(415);
        });
        it("judges the charset before the body object, the unknown fields and the conflict", async () => {
            vi.mocked(mockThemeService.createTheme).mockImplementation(() => { throw new ConflictError(); });
            vi.mocked(mockThemeService.updateTheme).mockImplementation(() => { throw new ConflictError(); });
            const response = await send(method, url, 'application/json; charset=latin1', JSON.stringify({ name: 'Musique', extra: 1 }));
            expect(response.statusCode).toBe(415);
        });
    });
    it("judges the charset of a PUT before its malformed path id", async () => {
        vi.mocked(mockUuidValidator.validate).mockReturnValue(false);
        const response = await send('PUT', '/api/v1/themes/not-a-uuid', 'application/json; charset=latin1');
        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(unsupportedMediaType);
    });
    it("judges the charset of a PUT before the not found theme", async () => {
        vi.mocked(mockThemeService.updateTheme).mockImplementation(() => { throw new NotFoundError('missing'); });
        const response = await send('PUT', `/api/v1/themes/${writeThemeId}`, 'application/json; charset=latin1');
        expect(response.statusCode).toBe(415);
    });
    it.each([
        ['GET', `/api/v1/themes/${writeThemeId}`, 200],
        ['GET', '/api/v1/themes', 200],
        ['DELETE', `/api/v1/themes/${writeThemeId}`, 204]
    ] as const)("still ignores the content type of a %s %s with charset=latin1", async (method, url, status) => {
        const response = await app.inject({ method, url, headers: { 'content-type': 'application/json; charset=latin1' } });
        expect(response.statusCode).toBe(status);
    });
});

describe("US-004/CA-08 and CA-26 - The content type is judged after the authentication and the role (decisions #82, #99 and #101)", () => {
    const writes = [
        ['POST', '/api/v1/themes'],
        ['PUT', `/api/v1/themes/${writeThemeId}`]
    ] as const;
    beforeEach(() => {
        app = Fastify();
        app.register(themeRoute, { themeService: mockThemeService, uuidValidator: mockUuidValidator, tokenValidator: mockTokenValidator, tokenDecoder: mockTokenDecoder, middleware: authenticationMiddleware });
    });
    it.each(writes)("keeps the 401 of a %s %s without token and without content type", async (method, url) => {
        vi.mocked(mockTokenValidator.validateToken).mockReturnValue(false);
        const response = await app.inject({ method, url });
        expect(response.statusCode).toBe(401);
    });
    it.each(writes)("keeps the 403 of a %s %s from a non admin without content type", async (method, url) => {
        vi.mocked(mockTokenDecoder.decode).mockReturnValue({ role: UserRole.PLAYER });
        const response = await app.inject({ method, url, headers: { authorization: 'Bearer player' } });
        expect(response.statusCode).toBe(403);
    });
    it.each(writes)("answers the 415 of a %s %s from an admin without content type", async (method, url) => {
        const response = await app.inject({ method, url, headers: { authorization: 'Bearer admin' } });
        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual(unsupportedMediaType);
    });
});

describe("US-004/CA-09 - Retrieve a theme by its ID", () => {
    it("should return a 200 HTML code", async () => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(200);
    });
});

describe("US-004/CA-10 - Inexisting theme", () => {
    it("should return a 404 HTML code", async () => {
        mockThemeService.getById = vi.fn().mockImplementation(() => { return undefined });
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({
            status: 404,
            error: 'NOT_FOUND',
            message: 'The requested theme was not found.'
        });
    });
});

describe("US-004/CA-11 - Wrong format for UUID", () => {
    it("should return a 400 HTML code", async () => {
        mockThemeService.getById = vi.fn().mockImplementation(() => { return { id: '1', name: 'Culture générale', created_at: new Date().toISOString(), last_updated_at: null } as Theme });
        mockUuidValidator.validate = vi.fn().mockReturnValue(false);
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes/1',
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(400);
    });

    it("should reply with the standard error body without calling the service", async () => {
        mockThemeService.getById = vi.fn();
        mockUuidValidator.validate = vi.fn().mockReturnValue(false);
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes/1',
            headers: { 'content-type': 'application/json' }
        });
        expect(response.json()).toEqual({
            status: 400,
            error: 'INVALID_UUID',
            message: 'The provided ID is not a valid UUID.'
        });
        expect(mockThemeService.getById).not.toHaveBeenCalled();
    });
});

describe("US-004/CA-12 - The body of a GET on a theme is ignored", () => {
    it.each([
        ['a valid JSON body', 'application/json', '{"name":"ignored"}'],
        ['an invalid JSON body', 'application/json', '{not json'],
        ['an XML body', 'application/xml', '<name>ignored</name>'],
        ['a plain text body', 'text/plain', 'ignored']
    ])("should reply 200 with the theme of the service - %s", async (_label, contentType, body) => {
        const theme = { id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'Culture générale', created_at: '2026-04-17T10:56:00Z', last_updated_at: null };
        mockThemeService.getById = vi.fn().mockReturnValue(theme);
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': contentType },
            body: body
        });
        expect(mockThemeService.getById).toHaveBeenCalledWith('019d92d2-e1f6-7d05-9803-3948dbc4c416');
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(theme);
    });
});

describe("US-004/CA-12a - The content-type of a GET on a theme is ignored", () => {
    it.each([
        ['text/plain'],
        ['application/x-www-form-urlencoded'],
        ['not a media type']
    ])("should reply 200 with the theme of the service without any body - %s", async (contentType) => {
        const theme = { id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'Culture générale', created_at: '2026-04-17T10:56:00Z', last_updated_at: null };
        mockThemeService.getById = vi.fn().mockReturnValue(theme);
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': contentType }
        });
        expect(mockThemeService.getById).toHaveBeenCalledWith('019d92d2-e1f6-7d05-9803-3948dbc4c416');
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(theme);
    });
});

describe("US-004/CA-13 - Get all themes with pagination", () => {
    it("should return 200 with the first theme", async () => {
        mockThemeService.getAll = vi.fn().mockImplementation(() => {
            return {
                data: [{
                    id: "019d9aa3-bfb7-7eaf-af2a-739ed8e0a2a6",
                    name: "First Theme",
                    created_at: "2026-04-17T10:56:00Z",
                    last_updated_at: null
                }],
                limit: 1,
                page: 1,
                total: 6,
                total_pages: 3
            } as Pagination<Theme>
        });
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes?page=1&limit=1',
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(200);
    });
    it("should return the two first themes", async () => {
        mockThemeService.getAll = vi.fn().mockImplementation(() => {
            return {
                data: [{
                    id: "019d9aa3-bfb7-7eaf-af2a-739ed8e0a2a6",
                    name: "First Theme",
                    created_at: "2026-04-17T10:56:00Z",
                    last_updated_at: null
                },
                {
                    id: "019d9aa8-4660-77f7-8766-2d26115ee22f",
                    name: "Second Theme",
                    created_at: "2026-04-17T10:57:00Z",
                    last_updated_at: null
                }],
                limit: 2,
                page: 1,
                total: 6,
                total_pages: 3
            } as Pagination<Theme>
        });
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes?page=1&limit=2',
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(200);
    });
});

describe("US-004/CA-18 - List a page beyond the total of themes", () => {
    it("should ask the service for a very high page and reply 200 with its empty page", async () => {
        const pagination = { data: [], page: 999, limit: 20, total: 6, total_pages: 1 } as Pagination<Theme>;
        mockThemeService.getAll = vi.fn().mockReturnValue(pagination);
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes?page=999',
            headers: { 'content-type': 'application/json' }
        });
        expect(mockThemeService.getAll).toHaveBeenCalledWith(999, 20);
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(pagination);
    });
});

describe("US-004/CA-19 - List the themes when none is stored", () => {
    it("should reply 200 with the empty pagination of the service", async () => {
        mockThemeService.getAll = vi.fn().mockReturnValue({ data: [], page: 1, limit: 20, total: 0, total_pages: 0 });
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes',
            headers: { 'content-type': 'application/json' }
        });
        expect(mockThemeService.getAll).toHaveBeenCalledWith(1, 20);
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ data: [], page: 1, limit: 20, total: 0, total_pages: 0 });
    });
});

describe("US-004/CA-15 - Parameters of pagination set by default", () => {
    it("should send page 1 and limit 20 by default", async () => {
        mockThemeService.getAll = vi.fn().mockImplementation(() => {
            return {
                data: [{
                    id: "019d9aa3-bfb7-7eaf-af2a-739ed8e0a2a6",
                    name: "First Theme",
                    created_at: "2026-04-17T10:56:00Z",
                    last_updated_at: null
                }],
                limit: 1,
                page: 1,
                total: 6,
                total_pages: 3
            } as Pagination<Theme>
        });
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes',
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(200);
        expect(mockThemeService.getAll).toHaveBeenCalledWith(1, 20);
    });
});

describe("US-004 - Pagination parameters sent to the service as numbers", () => {
    it("should send page 2 and limit 5 as numbers", async () => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes?page=2&limit=5',
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(200);
        expect(mockThemeService.getAll).toHaveBeenCalledWith(2, 5);
    });
});

const invalidPaginationBody = { status: 400, error: 'INVALID_PAGINATION', message: 'Invalid pagination parameters.' };

describe("US-004/CA-16 - Limit must be equal or less than 100", () => {
    it("should send a 400 error code", async () => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes?limit=101',
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidPaginationBody);
    });
});

describe("US-004/CA-16 - A limit of exactly 100 is accepted", () => {
    it("should send a limit of 100 to the service", async () => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes?limit=100',
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(200);
        expect(mockThemeService.getAll).toHaveBeenCalledWith(1, 100);
    });
});

describe("US-004/CA-17 - When pagination parameters are invalid", () => {
    it("should send a 400 error code - negative page", async () => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes?page=-1',
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidPaginationBody);
    });
    it("should send a 400 error code - negative limit", async () => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes?limit=-1',
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidPaginationBody);
    });
    it("should send a 400 error code - 0 page", async () => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes?page=0',
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidPaginationBody);
    });
    it("should send a 400 error code - 0 limit", async () => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes?limit=0',
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidPaginationBody);
    });
    it("should send a 400 error code - not numeric page", async () => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes?page=A',
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidPaginationBody);
    });
    it("should send a 400 error code - not numeric limit", async () => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes?limit=B',
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidPaginationBody);
    });
});

describe("US-004/CA-17 - When a pagination parameter is not written as digits without a leading zero", () => {
    it.each([
        ['page', '007'], ['page', '1.5'], ['page', '1e1'], ['page', '0x10'], ['page', ''],
        ['limit', '007'], ['limit', '1.5'], ['limit', '1e1'], ['limit', '0x10'], ['limit', '']
    ])("should send a 400 error and not ask the service - %s=%s", async (name, value) => {
        const response = await app.inject({
            method: 'GET',
            url: `/api/v1/themes?${name}=${value}`,
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidPaginationBody);
        expect(mockThemeService.getAll).not.toHaveBeenCalled();
    });
});

describe("US-004/CA-18 - A page beyond the largest safe integer is refused", () => {
    it.each(['9007199254740992', '9223372036854775808', '99999999999999999999'])("should send a 400 error and not ask the service - page=%s", async (page) => {
        const response = await app.inject({
            method: 'GET',
            url: `/api/v1/themes?page=${page}`,
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidPaginationBody);
        expect(mockThemeService.getAll).not.toHaveBeenCalled();
    });
    it("should still accept the largest safe integer as a page", async () => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes?page=9007199254740991',
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(200);
        expect(mockThemeService.getAll).toHaveBeenCalledWith(9007199254740991, 20);
    });
});

describe("US-004/CA-19a - Wrong content-type", () => {
    it("should return a 200 HTML code", async () => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes?page=1&limit=1',
            headers: { 'content-type': 'application/xml' }
        });
        expect(response.statusCode).toBe(200);
    });
});

describe("US-004/CA-20 - Update an existing theme", () => {
    it('should update the theme successfully', async () => {
        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: "019d92d2-e1f6-7d05-9803-3948dbc4c416", name: "Culture générale 2" })
        });
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'Culture générale 2', created_at: anyString, last_updated_at: anyString });
        expect(mockThemeService.updateTheme).toHaveBeenCalledWith('019d92d2-e1f6-7d05-9803-3948dbc4c416', 'Culture générale 2');
    });
});

describe("US-004/CA-21 - Format an existing theme", () => {
    it("should trim the new name", async () => {
        mockThemeService.updateTheme = vi.fn().mockImplementation(() => { throw new ValidationError('Theme name is too long.'); });
        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: "019d92d2-e1f6-7d05-9803-3948dbc4c416", name: "Culture générale avec un nom beaucoup trop long que ce qui est autorisé" })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'VALIDATION_ERROR', message: 'Theme name is too long.' });
        expect(mockThemeService.updateTheme).toHaveBeenCalledWith("019d92d2-e1f6-7d05-9803-3948dbc4c416", "Culture générale avec un nom beaucoup trop long que ce qui est autorisé");
    });
});

describe('US-004/CA-24 - Update Theme with other existing name', () => {
    it('should return a conflict error for existing theme name', async () => {
        mockThemeService.updateTheme = vi.fn().mockImplementation(() => { throw new ConflictError(); });
        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'Un nom de thème qui existe déjà' })
        });
        expect(response.statusCode).toBe(409);
        expect(response.json()).toEqual({ status: 409, error: 'THEME_ALREADY_EXISTS', message: 'A theme with this name already exists.' });
        expect(mockThemeService.updateTheme).toHaveBeenCalledWith('019d92d2-e1f6-7d05-9803-3948dbc4c416', 'Un nom de thème qui existe déjà');
    });
});

describe("US-004/CA-22 - Update a theme with its own name written in another case", () => {
    it("should send the name as written and reply 200 with the unchanged theme of the service", async () => {
        const unchangedTheme = { id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'Culture générale', created_at: '2026-04-17T10:56:00Z', last_updated_at: null };
        mockThemeService.updateTheme = vi.fn().mockReturnValue(unchangedTheme);
        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'CULTURE générale' })
        });
        expect(mockThemeService.updateTheme).toHaveBeenCalledWith('019d92d2-e1f6-7d05-9803-3948dbc4c416', 'CULTURE générale');
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(unchangedTheme);
    });
});

describe("US-004/CA-23 - Id should be the same in body and url", () => {
    it("should return a id_mismatch error", async () => {
        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: '019da051-e379-74e7-b446-65518f88cc3a', name: 'Un nom de thème qui existe déjà' })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'ID_MISMATCH', message: 'The ID in the request body does not match the URL parameter.' });
        expect(mockThemeService.updateTheme).not.toHaveBeenCalled();
    });
});

describe("US-004/CA-25 - Unknown id", () => {
    it("should return a not found error", async () => {
        mockThemeService.updateTheme = vi.fn().mockImplementation(() => { throw new NotFoundError(); });
        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'Inconnu' })
        });
        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({
            status: 404,
            error: 'NOT_FOUND',
            message: 'The requested theme was not found.'
        });
    });
});

describe("US-004/CA-26 - Wrong content-type", () => {
    it("should return a 415 error code", async () => {
        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': 'application/xml' },
            body: JSON.stringify({ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'Inconnu' })
        });
        expect(response.statusCode).toBe(415);
        expect(response.json()).toEqual({ code: 'FST_ERR_CTP_INVALID_MEDIA_TYPE', error: 'Unsupported Media Type', message: 'Unsupported Media Type', statusCode: 415 });
        expect(mockThemeService.createTheme).not.toHaveBeenCalled();
    });
    it("should return a 415 error code for a plain text body", async () => {
        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': 'text/plain' },
            body: JSON.stringify({ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'Inconnu' })
        });
        expect(response.statusCode).toBe(415);
        expect(mockThemeService.updateTheme).not.toHaveBeenCalled();
    });
});

describe("US-004/CA-27 - Unknown fields", () => {
    it("should return an error 400 with a mispelled property", async () => {
        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'Inconnu', nem: 'Inconnu' })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'UNKNOWN_FIELDS', message: 'Unknown field(s): nem.' });
        expect(mockThemeService.updateTheme).not.toHaveBeenCalled();
    });
    it("should return an error 400 with an unknown property", async () => {
        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'Inconnu', active: false })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'UNKNOWN_FIELDS', message: 'Unknown field(s): active.' });
        expect(mockThemeService.updateTheme).not.toHaveBeenCalled();
    });
    it("should list every unknown property in the message", async () => {
        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'Inconnu', active: false, size: 3 })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'UNKNOWN_FIELDS', message: 'Unknown field(s): active, size.' });
        expect(mockThemeService.updateTheme).not.toHaveBeenCalled();
    });
});

const themeUrl = '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416';
const invalidUuidBody = { status: 400, error: 'INVALID_UUID', message: 'The provided ID is not a valid UUID.' };
const putTheme = (url: string, payload: string) => app.inject({ method: 'PUT', url, headers: { 'content-type': 'application/json' }, payload });

describe("US-004/CA-25a - A malformed id in the path of a PUT is refused (decisions #98 and #99)", () => {
    it("should answer 400 INVALID_UUID without calling the service when the injected validator refuses the id of the path", async () => {
        mockUuidValidator.validate = vi.fn().mockReturnValue(false);
        const response = await putTheme('/api/v1/themes/not-a-uuid', JSON.stringify({ name: 'Culture générale 2' }));
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidUuidBody);
        expect(mockUuidValidator.validate).toHaveBeenCalledWith('not-a-uuid');
        expect(mockThemeService.updateTheme).not.toHaveBeenCalled();
    });
    it("should let the injected validator judge the id of the path: an id it accepts reaches the service", async () => {
        mockUuidValidator.validate = vi.fn().mockReturnValue(true);
        const response = await putTheme('/api/v1/themes/018e4f5a-0000-0000-0000-000000000000', JSON.stringify({ name: 'Culture générale 2' }));
        expect(response.statusCode).toBe(200);
        expect(mockThemeService.updateTheme).toHaveBeenCalledWith('018e4f5a-0000-0000-0000-000000000000', 'Culture générale 2');
    });
    it("should judge the path before the body", async () => {
        mockUuidValidator.validate = vi.fn().mockReturnValue(false);
        const response = await putTheme('/api/v1/themes/not-a-uuid', 'null');
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidUuidBody);
    });
});

describe("US-004/rank 5 - A body that is not a JSON object is refused with INVALID_BODY (decision #99)", () => {
    it.each(['null', '[]', '["Culture"]', '"Culture"', '42', 'true'])("should answer 400 INVALID_BODY for %s without calling the service", async (payload) => {
        const response = await putTheme(themeUrl, payload);
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'INVALID_BODY', message: 'Request body must be a JSON object.' });
        expect(mockThemeService.updateTheme).not.toHaveBeenCalled();
    });
});

describe("US-004/CA-23 - The id of the body is judged after the path and before the rest of the body (decision #99)", () => {
    beforeEach(() => {
        mockUuidValidator.validate = vi.fn((id: string) => id !== 'not-a-uuid');
    });
    it.each([
        ['a malformed string', '"not-a-uuid"'],
        ['null', 'null'],
        ['a number', '42'],
        ['a boolean', 'true'],
        ['an array holding the id of the path', '["019d92d2-e1f6-7d05-9803-3948dbc4c416"]'],
        ['an object', '{}']
    ])("should answer 400 INVALID_UUID for an id that is %s, even with a missing name", async (_label, id) => {
        const response = await putTheme(themeUrl, `{"id":${id}}`);
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidUuidBody);
        expect(mockThemeService.updateTheme).not.toHaveBeenCalled();
    });
    it("should let the injected validator judge the id of the body, not only the one of the path", async () => {
        const idOfBody = '019da051-e379-74e7-b446-65518f88cc3a';
        mockUuidValidator.validate = vi.fn((id: string) => id !== idOfBody);
        const response = await putTheme(themeUrl, JSON.stringify({ id: idOfBody, name: 'Culture générale 2' }));
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidUuidBody);
        expect(mockUuidValidator.validate).toHaveBeenCalledWith(idOfBody);
        expect(mockThemeService.updateTheme).not.toHaveBeenCalled();
    });
    it("should answer INVALID_UUID, not ID_MISMATCH, for a malformed id that differs from the path", async () => {
        const response = await putTheme(themeUrl, JSON.stringify({ id: 'not-a-uuid', name: 'Culture générale 2' }));
        expect(response.json()).toEqual(invalidUuidBody);
    });
    it("should answer ID_MISMATCH before a mistyped name, a missing name and an unknown field", async () => {
        const response = await putTheme(themeUrl, JSON.stringify({ id: '019da051-e379-74e7-b446-65518f88cc3a', name: 42, extra: true }));
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'ID_MISMATCH', message: 'The ID in the request body does not match the URL parameter.' });
    });
});

describe("US-004/CA-21 - A mistyped name is refused (decisions #99 and #100)", () => {
    it.each(['42', 'true', '["Culture"]', '{"first":"Culture"}', '0', 'false', '[]'])("should answer 400 VALIDATION_ERROR for a name written %s without calling the service", async (name) => {
        const response = await putTheme(themeUrl, `{"name":${name}}`);
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'VALIDATION_ERROR', message: 'Theme name must be a string.' });
        expect(mockThemeService.updateTheme).not.toHaveBeenCalled();
    });
    it("should judge a mistyped name before an unknown field", async () => {
        const response = await putTheme(themeUrl, JSON.stringify({ name: 42, extra: true }));
        expect(response.json()).toEqual({ status: 400, error: 'VALIDATION_ERROR', message: 'Theme name must be a string.' });
    });
});

describe("US-004/CA-21 - A missing or null name is refused (decisions #99 and #100)", () => {
    it.each(['{}', '{"name":null}', '{"id":"019d92d2-e1f6-7d05-9803-3948dbc4c416"}', '{"id":"019d92d2-e1f6-7d05-9803-3948dbc4c416","name":null}'])("should answer 400 VALIDATION_ERROR for %s without calling the service", async (payload) => {
        const response = await putTheme(themeUrl, payload);
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'VALIDATION_ERROR', message: 'Theme name is required.' });
        expect(mockThemeService.updateTheme).not.toHaveBeenCalled();
    });
    it("should judge a missing name before an unknown field", async () => {
        const response = await putTheme(themeUrl, JSON.stringify({ nem: 'Culture' }));
        expect(response.json()).toEqual({ status: 400, error: 'VALIDATION_ERROR', message: 'Theme name is required.' });
    });
});

describe("US-004/CA-27 - An unknown field is judged after the name and before its form (decision #99)", () => {
    it("should answer UNKNOWN_FIELDS for a well typed name next to an unknown field, without calling the service", async () => {
        const response = await putTheme(themeUrl, JSON.stringify({ name: 'm', extra: true }));
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: 'UNKNOWN_FIELDS', message: 'Unknown field(s): extra.' });
        expect(mockThemeService.updateTheme).not.toHaveBeenCalled();
    });
});

describe("US-004/CA-28 - Delete route", () => {
    it("should return a 204 code", async () => {
        const response = await app.inject({
            method: 'DELETE',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416'
        });
        expect(response.statusCode).toBe(204);
        expect(mockThemeService.deleteTheme).toHaveBeenCalled();
    });
    it("should ignore the body", async () => {
        const response = await app.inject({
            method: 'DELETE',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            body: JSON.stringify({ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'Inconnu', active: false }),
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(204);
        expect(mockThemeService.deleteTheme).toHaveBeenCalled();
    });
    it("should ignore the content type", async () => {
        const response = await app.inject({
            method: 'DELETE',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(204);
        expect(mockThemeService.deleteTheme).toHaveBeenCalled();
    });
    it("should ignore a plain text content type", async () => {
        const response = await app.inject({
            method: 'DELETE',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': 'text/plain' },
            body: 'ignored'
        });
        expect(response.statusCode).toBe(204);
        expect(mockThemeService.deleteTheme).toHaveBeenCalled();
    });
});

describe("US-004/CA-31 (decision #107) - The body of a DELETE stays under the default limit of 1 MiB", () => {
    it.each([
        ["1 MiB exactly", 1024 * 1024, 204],
        ["1 MiB and one byte", 1024 * 1024 + 1, 413]
    ])("should answer %s with %s", async (_label, size, status) => {
        const response = await app.inject({
            method: 'DELETE',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': 'text/plain' },
            body: 'a'.repeat(size)
        });
        expect(response.statusCode).toBe(status);
        expect(mockThemeService.deleteTheme).toHaveBeenCalledTimes(status === 204 ? 1 : 0);
    });
});

describe("US-004/CA-31a - The content type of a DELETE is ignored whatever its value (decision #82)", () => {
    it.each([
        ['application/xml', { 'content-type': 'application/xml' }, '<ignored/>'],
        ['application/x-www-form-urlencoded', { 'content-type': 'application/x-www-form-urlencoded' }, 'ignored=1'],
        ['application/octet-stream', { 'content-type': 'application/octet-stream' }, 'ignored'],
        ['a value that is not a media type', { 'content-type': 'not a media type' }, 'ignored'],
        ['an empty value', { 'content-type': '' }, 'ignored'],
        ['no content type at all, with a body', {}, 'ignored']
    ])("should answer 204 and delete the theme for %s", async (_label, headers, payload) => {
        const response = await app.inject({ method: 'DELETE', url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416', headers, payload });
        expect(response.statusCode).toBe(204);
        expect(mockThemeService.deleteTheme).toHaveBeenCalledWith('019d92d2-e1f6-7d05-9803-3948dbc4c416');
    });
    it("should answer 204 for a content type of any kind without a body", async () => {
        const response = await app.inject({ method: 'DELETE', url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416', headers: { 'content-type': 'application/xml' } });
        expect(response.statusCode).toBe(204);
        expect(mockThemeService.deleteTheme).toHaveBeenCalledWith('019d92d2-e1f6-7d05-9803-3948dbc4c416');
    });
    it("should refuse a malformed id whatever the content type, still without calling the service", async () => {
        mockUuidValidator.validate = vi.fn().mockReturnValue(false);
        const response = await app.inject({ method: 'DELETE', url: '/api/v1/themes/not-a-uuid', headers: { 'content-type': 'application/xml' }, payload: '<ignored/>' });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidUuidBody);
        expect(mockThemeService.deleteTheme).not.toHaveBeenCalled();
    });
});

describe("US-004/CA-29a - A malformed id in the path of a DELETE is refused (decision #98)", () => {
    it("should answer 400 INVALID_UUID without calling the service when the injected validator refuses the id", async () => {
        mockUuidValidator.validate = vi.fn().mockReturnValue(false);
        const response = await app.inject({ method: 'DELETE', url: '/api/v1/themes/not-a-uuid' });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidUuidBody);
        expect(mockUuidValidator.validate).toHaveBeenCalledWith('not-a-uuid');
        expect(mockThemeService.deleteTheme).not.toHaveBeenCalled();
    });
    it("should refuse the id whatever the content type and the body, which are ignored", async () => {
        mockUuidValidator.validate = vi.fn().mockReturnValue(false);
        const response = await app.inject({ method: 'DELETE', url: '/api/v1/themes/not-a-uuid', headers: { 'content-type': 'text/plain' }, body: 'ignored' });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual(invalidUuidBody);
        expect(mockThemeService.deleteTheme).not.toHaveBeenCalled();
    });
    it("should let the injected validator judge the id: an id it accepts reaches the service", async () => {
        mockUuidValidator.validate = vi.fn().mockReturnValue(true);
        const response = await app.inject({ method: 'DELETE', url: '/api/v1/themes/018e4f5a-0000-0000-0000-000000000000' });
        expect(response.statusCode).toBe(204);
        expect(mockThemeService.deleteTheme).toHaveBeenCalledWith('018e4f5a-0000-0000-0000-000000000000');
    });
});

describe("US-004/CA-29 - Delete unfound theme", () => {
    it("should return a 404 not found error", async () => {
        mockThemeService.deleteTheme = vi.fn().mockImplementation(() => { throw new NotFoundError(); });
        const response = await app.inject({
            method: 'DELETE',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416'
        });
        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({
            status: 404,
            error: 'NOT_FOUND',
            message: 'The requested theme was not found.'
        });
    });
});

describe("US-004/CA-30 - Delete theme with questions", () => {
    it("should return a 409 error", async () => {
        mockThemeService.deleteTheme = vi.fn().mockImplementation(() => { throw new ThemeHasQuestionsError(); });
        const response = await app.inject({
            method: 'DELETE',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416'
        });
        expect(response.statusCode).toBe(409);
        expect(response.json()).toEqual({
            status: 409,
            error: 'THEME_HAS_QUESTIONS',
            message: 'Cannot delete this theme: questions are still associated with it.'
        });
    });
});

describe("US-004/CA-32 - Request without authorization", () => {
    beforeEach(() => {
        app = Fastify();
        app.register(themeRoute, { themeService: mockThemeService, uuidValidator: mockUuidValidator, tokenValidator: mockTokenValidator, tokenDecoder: mockTokenDecoder, middleware: authenticationMiddleware });
    });
    it("should return a 401 error", async () => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': 'application/json' }
        });
        expect(response.statusCode).toBe(401);
    });
});

describe("US-004/CA-36 - Unexpected error", () => {
    it("should return a 500 error", async () => {
        mockThemeService.updateTheme = vi.fn().mockImplementation(() => { throw new Error(); });
        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'Inconnu' })
        });
        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual({
            status: 500,
            error: 'INTERNAL_SERVER_ERROR',
            message: 'An unexpected error occurred. Please try again later.'
        });
    });
});

describe("US-004/CA-36 - Unexpected error on a read", () => {
    const standardBody = {
        status: 500,
        error: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected error occurred. Please try again later.'
    };

    it("should return the standard 500 body when reading a theme by its id fails", async () => {
        mockThemeService.getById = vi.fn().mockImplementation(() => { throw new Error('no such table: T_THEME_THM'); });
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416'
        });
        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(standardBody);
    });

    it("should return the standard 500 body when listing the themes fails", async () => {
        mockThemeService.getAll = vi.fn().mockImplementation(() => { throw new Error('no such table: T_THEME_THM'); });
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes'
        });
        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(standardBody);
    });
});

describe("US-004/CA-36 - Log the technical details of an unexpected error", () => {
    let logLines: string[];

    beforeEach(() => {
        logLines = [];
        app = Fastify({
            logger: {
                level: 'error',
                stream: { write: (line: string) => { logLines.push(line); } }
            }
        });
        app.register(themeRoute, { themeService: mockThemeService, uuidValidator: mockUuidValidator, tokenValidator: mockTokenValidator, tokenDecoder: mockTokenDecoder, middleware: mockMiddleware });
    });

    it("should log the unexpected error with its technical message at error level", async () => {
        mockThemeService.updateTheme = vi.fn().mockImplementation(() => { throw new Error('SQLITE_BUSY: database is locked'); });

        await app.inject({
            method: 'PUT',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'Inconnu' })
        });

        const logs = logLines.map(line => JSON.parse(line) as Record<string, unknown>);
        expect(logs).toContainEqual(expect.objectContaining({
            level: 50,
            err: sqliteBusyError
        }));
    });

    it("should log the unexpected error of a read by id with its technical message at error level", async () => {
        mockThemeService.getById = vi.fn().mockImplementation(() => { throw new Error('SQLITE_BUSY: database is locked'); });

        await app.inject({ method: 'GET', url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416' });

        const logs = logLines.map(line => JSON.parse(line) as Record<string, unknown>);
        expect(logs).toContainEqual(expect.objectContaining({
            level: 50,
            err: sqliteBusyError
        }));
    });

    it("should log the unexpected error of a list with its technical message at error level", async () => {
        mockThemeService.getAll = vi.fn().mockImplementation(() => { throw new Error('SQLITE_BUSY: database is locked'); });

        await app.inject({ method: 'GET', url: '/api/v1/themes' });

        const logs = logLines.map(line => JSON.parse(line) as Record<string, unknown>);
        expect(logs).toContainEqual(expect.objectContaining({
            level: 50,
            err: sqliteBusyError
        }));
    });

    it("should not log an expected error", async () => {
        mockThemeService.updateTheme = vi.fn().mockImplementation(() => { throw new ConflictError(); });

        const response = await app.inject({
            method: 'PUT',
            url: '/api/v1/themes/019d92d2-e1f6-7d05-9803-3948dbc4c416',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: '019d92d2-e1f6-7d05-9803-3948dbc4c416', name: 'Inconnu' })
        });

        expect(response.statusCode).toBe(409);
        expect(logLines).toEqual([]);
    });
});
