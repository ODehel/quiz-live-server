import { beforeEach, describe, expect, it, Mock, vi } from "vitest";
import { TokenValidator } from "./token-validator.interface";
import Fastify, { FastifyInstance } from "fastify";
import authenticationMiddleware, { readerAuthenticationMiddleware } from "./authentication-middleware";
import { TokenDecoder } from "./token-decoder.interface";
import { UserRole } from "../users/user-role";

const unauthorizedBody = {
    status: 401,
    error: 'UNAUTHORIZED',
    message: 'Authentication token is missing or invalid.'
};

const forbiddenBody = {
    status: 403,
    error: 'FORBIDDEN',
    message: 'You do not have permission to perform this action.'
};

describe("US-004/CA-32 - Test of the middleware", () => {
    let mockTokenValidator: TokenValidator;
    let mockTokenDecoder: TokenDecoder;
    let app: FastifyInstance;
    beforeEach(() => {
        mockTokenValidator = {
            validateToken: vi.fn().mockReturnValue(true),
            inspectToken: vi.fn()
        };
        mockTokenDecoder = {
            decode: vi.fn().mockReturnValue({ role: UserRole.ADMIN })
        };
        app = Fastify();
        authenticationMiddleware(app, { tokenValidator: mockTokenValidator, tokenDecoder: mockTokenDecoder });
        app.get('/api/v1/themes', () => {
            return { status: 'ok' };
        });
    });
    it("should return a HTML 200", async () => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes',
            headers: { 'Authorization': 'Bearer blabla' }
        })
        expect(response.statusCode).toBe(200);
    });
});

describe("US-004/CA-32 - No token", () => {
    let mockTokenValidator: TokenValidator;
    let mockTokenDecoder: TokenDecoder;
    let app: FastifyInstance;
    beforeEach(() => {
        mockTokenValidator = {
            validateToken: vi.fn(),
            inspectToken: vi.fn()
        };
        mockTokenDecoder = {
            decode: vi.fn().mockReturnValue({ role: UserRole.PLAYER })
        };
        app = Fastify();
        authenticationMiddleware(app, { tokenValidator: mockTokenValidator, tokenDecoder: mockTokenDecoder });
        app.get("/api/v1/themes", () => {
            return { status: 'Missing token' };
        });
    });
    it("should return a HTML 401", async() => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes'
        })
        expect(response.statusCode).toBe(401);
    });
    it("should answer with the standard UNAUTHORIZED error body", async() => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes'
        })
        expect(response.json()).toEqual(unauthorizedBody);
    });
});

describe("US-004/CA-32 - Invalid token", () => {
    let mockTokenValidator: TokenValidator;
    let mockTokenDecoder: TokenDecoder;
    let app: FastifyInstance;
    beforeEach(() => {
        mockTokenValidator = {
            validateToken: vi.fn().mockReturnValue(false),
            inspectToken: vi.fn()
        };
        mockTokenDecoder = {
            decode: vi.fn().mockReturnValue({ role: UserRole.PLAYER })
        };
        app = Fastify();
        authenticationMiddleware(app, { tokenValidator: mockTokenValidator, tokenDecoder: mockTokenDecoder });
        app.get("/api/v1/themes", () => {
            return { status: 'Invalid token' };
        });
    });
    it("should return a HTML 401", async() => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes',
            headers: { 'Authorization': 'Bearer blabla' }
        })
        expect(response.statusCode).toBe(401);
    });
    it("should answer with the standard UNAUTHORIZED error body", async() => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes',
            headers: { 'Authorization': 'Bearer blabla' }
        })
        expect(response.json()).toEqual(unauthorizedBody);
    });
});

describe("US-004/CA-33 - Valid token but wrong role", () => {
    let mockTokenValidator: TokenValidator;
    let mockTokenDecoder: TokenDecoder;
    let app: FastifyInstance;
    beforeEach(() => {
        mockTokenValidator = {
            validateToken: vi.fn().mockReturnValue(true),
            inspectToken: vi.fn()
        };
        mockTokenDecoder = {
            decode: vi.fn().mockReturnValue({ role: UserRole.PLAYER })
        };
        app = Fastify();
        authenticationMiddleware(app, { tokenValidator: mockTokenValidator, tokenDecoder: mockTokenDecoder });
        app.get("/api/v1/themes", () => {
            return { status: 'Wrong role' };
        });
    });
    it("should return a HTML 403", async() => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes',
            headers: { 'Authorization': 'Bearer blabla' }
        })
        expect(response.statusCode).toBe(403);
    });
    it("should answer with the standard FORBIDDEN error body", async() => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes',
            headers: { 'Authorization': 'Bearer blabla' }
        })
        expect(response.json()).toEqual(forbiddenBody);
    });
});

describe("US-004/CA-33 - Valid token that cannot be decoded", () => {
    let mockTokenValidator: TokenValidator;
    let mockTokenDecoder: TokenDecoder;
    let app: FastifyInstance;
    beforeEach(() => {
        mockTokenValidator = {
            validateToken: vi.fn().mockReturnValue(true),
            inspectToken: vi.fn()
        };
        mockTokenDecoder = {
            decode: vi.fn().mockReturnValue(undefined)
        };
        app = Fastify();
        authenticationMiddleware(app, { tokenValidator: mockTokenValidator, tokenDecoder: mockTokenDecoder });
        app.get("/api/v1/themes", () => {
            return { status: 'Undecodable token' };
        });
    });
    it("should return a HTML 403", async() => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes',
            headers: { 'Authorization': 'Bearer blabla' }
        })
        expect(response.statusCode).toBe(403);
    });
    it("should answer with the standard FORBIDDEN error body", async() => {
        const response = await app.inject({
            method: 'GET',
            url: '/api/v1/themes',
            headers: { 'Authorization': 'Bearer blabla' }
        })
        expect(response.json()).toEqual(forbiddenBody);
    });
});

// US-016/CA-31 to CA-35 (decision #199): the media files are read with any valid token, admin or buzzer.
describe("US-016/CA-33 to CA-35 - The middleware of the readers of the media files", () => {
    let validateToken: Mock<TokenValidator["validateToken"]>;
    let decode: Mock<TokenDecoder["decode"]>;
    let reader: FastifyInstance;
    beforeEach(() => {
        validateToken = vi.fn<TokenValidator["validateToken"]>().mockReturnValue(true);
        decode = vi.fn<TokenDecoder["decode"]>().mockReturnValue({ role: UserRole.PLAYER });
        reader = Fastify();
        readerAuthenticationMiddleware(reader, { tokenValidator: { validateToken, inspectToken: vi.fn() }, tokenDecoder: { decode } });
        reader.get("/uploads/questions/:filename", () => "the file");
    });
    const readWith = (headers: Record<string, string>) => reader.inject({ method: "GET", url: "/uploads/questions/a-file", headers });

    it.each([UserRole.PLAYER, UserRole.ADMIN])("lets a valid token of the role %s through", async (role) => {
        decode.mockReturnValue({ role });

        const response = await readWith({ authorization: "Bearer a-token" });

        expect([response.statusCode, response.body]).toEqual([200, "the file"]);
    });

    it.each([
        ["without a token", {}, true],
        ["with a token that is not valid", { authorization: "Bearer a-token" }, false]
    ])("US-016/CA-34 answers 401 UNAUTHORIZED %s", async (_case, headers, valid) => {
        validateToken.mockReturnValue(valid);

        const response = await readWith(headers);

        expect(response.statusCode).toBe(401);
        expect(response.json()).toEqual(unauthorizedBody);
    });

    it("US-016/CA-35 answers 403 FORBIDDEN to a valid token whose role cannot be read", async () => {
        decode.mockReturnValue(undefined);

        const response = await readWith({ authorization: "Bearer a-token" });

        expect(response.statusCode).toBe(403);
        expect(response.json()).toEqual(forbiddenBody);
    });
});

// US-004/CA-32 and SECURITE-TRANSVERSALE: the header is `Bearer <token>`, the prefix exact (capital B, lower case rest) followed by one space.
describe.each([
    ["admin", authenticationMiddleware],
    ["reader", readerAuthenticationMiddleware]
])("US-004/CA-32 - The %s middleware reads the token after the exact prefix `Bearer `", (_name, middleware) => {
    let validateToken: Mock<TokenValidator["validateToken"]>;
    let app: FastifyInstance;
    beforeEach(() => {
        validateToken = vi.fn<TokenValidator["validateToken"]>().mockReturnValue(true);
        app = Fastify();
        middleware(app, { tokenValidator: { validateToken, inspectToken: vi.fn() }, tokenDecoder: { decode: vi.fn().mockReturnValue({ role: UserRole.ADMIN }) } });
        app.get("/protected", () => "the resource");
    });
    const readWith = (authorization: string) => app.inject({ method: "GET", url: "/protected", headers: { authorization } });

    it("hands the token that follows the prefix to the validator", async () => {
        const response = await readWith("Bearer a-token");

        expect(response.statusCode).toBe(200);
        expect(validateToken).toHaveBeenCalledWith("a-token");
    });

    it.each([
        ["a bare token", "a-token"],
        ["a token behind seven characters that are not the prefix", "XXXXXXXa-token"],
        ["the prefix behind other characters", "Token Bearer a-token"],
        ["a lower case prefix", "bearer a-token"],
        ["an upper case prefix", "BEARER a-token"],
        ["another scheme", "Basic a-token"],
        ["the prefix without a token", "Bearer"],
        ["the prefix and its space without a token", "Bearer "],
        ["two spaces after the prefix", "Bearer  a-token"],
        ["no space after the prefix", "Bearera-token"],
        ["a tab after the prefix", "Bearer\ta-token"]
    ])("answers 401 UNAUTHORIZED to %s, valid as the token may be", async (_case, authorization) => {
        const response = await readWith(authorization);

        expect(response.statusCode).toBe(401);
        expect(response.json()).toEqual(unauthorizedBody);
        expect(validateToken).not.toHaveBeenCalled();
    });
});
