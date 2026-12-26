import { afterEach, beforeEach, describe, expect, inject, it, vi } from "vitest";
import authenticationMiddleware from "../authentication/authentication-middleware";
import { QuizServer } from "../quiz-server";
import { rateLimitedTo, serverConfiguration } from "../test-support/server-configuration";
import { routesProtectedBy } from "../test-support/routes-protected-by";
import { UserRole } from "../users/user-role";

const FINGERPRINT_URL = "/api/v1/certificate/fingerprint";
const UNAUTHORIZED = { status: 401, error: "UNAUTHORIZED", message: "Authentication token is missing or invalid." };
const FORBIDDEN = { status: 403, error: "FORBIDDEN", message: "You do not have permission to perform this action." };

// The whole hub, which accepts the tokens "admin" and "buzzer", limited to three requests a minute.
describe("The fingerprint of the certificate on the assembled hub (US-024)", () => {
    let server: QuizServer;
    beforeEach(async () => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        const protection = {
            tokenValidator: { validateToken: (token: string) => ["admin", "buzzer"].includes(token), inspectToken: vi.fn() },
            tokenDecoder: { decode: (token: string) => ({ role: token === "admin" ? UserRole.ADMIN : UserRole.PLAYER }) },
            middleware: authenticationMiddleware
        };
        server = new QuizServer({ ...routesProtectedBy(protection), server: serverConfiguration({ rateLimitMiddleware: rateLimitedTo(3) }) });
        await server.start();
    });
    afterEach(async () => {
        await server.stop();
        vi.restoreAllMocks();
    });

    function ask(token: string | undefined, method: "GET" | "POST" = "GET") {
        return server.inject({ method, url: FINGERPRINT_URL, headers: token === undefined ? {} : { authorization: "Bearer " + token } });
    }

    it("US-024/CA-9 gives the admin the fingerprint of the certificate that the hub presents, and nothing else", async () => {
        const response = await ask("admin");

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ fingerprint: inject("hubCertificate").fingerprint });
    });

    it.each([
        ["without a token", undefined, UNAUTHORIZED],
        ["with a token that is not valid", "unknown", UNAUTHORIZED],
        ["with the token of a buzzer", "buzzer", FORBIDDEN]
    ])("US-024/CA-10 refuses a request %s", async (_case, token, refusal) => {
        const response = await ask(token);

        expect(response.statusCode).toBe(refusal.status);
        expect(response.json()).toEqual(refusal);
    });

    it("US-024/CA-10 answers 405 with Allow GET to another method", async () => {
        const response = await ask("admin", "POST");

        expect([response.statusCode, response.headers["allow"]]).toEqual([405, "GET"]);
    });

    it("US-024/CA-10 counts in the common limit of requests", async () => {
        const statusCodes: number[] = [];
        for (let request = 1; request <= 4; request++) statusCodes.push((await ask("admin")).statusCode);

        expect(statusCodes).toEqual([200, 200, 200, 429]);
    });
});
