import Fastify, { FastifyInstance } from "fastify";
import { beforeEach, describe, expect, it } from "vitest";
import { sendInternalError } from "./send-internal-error";

let app: FastifyInstance;

beforeEach(() => {
    app = Fastify({ genReqId: () => "the-request" });
    app.get("/fails", (_request, reply) => sendInternalError(reply));
});

describe("sendInternalError(reply)", () => {
    it("US-022/CA-19 answers the standard 500 with the correlation id of the request, in this order of fields", async () => {
        const response = await app.inject("/fails");

        expect(response.statusCode).toBe(500);
        expect(response.body).toBe('{"status":500,"error":"INTERNAL_SERVER_ERROR","message":"An unexpected error occurred. Please try again later.","correlation_id":"the-request"}');
    });
});
