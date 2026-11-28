import Fastify, { FastifyInstance } from "fastify";
import { beforeEach, describe, expect, it } from "vitest";
import { Refusal, sendRefusal } from "./send-refusal";

class FirstError extends Error { }
class SecondError extends Error { }

const REFUSALS: Refusal[] = [
    { type: FirstError, status: 400, error: "FIRST", message: error => `First: ${error.message}` },
    { type: SecondError, status: 404, error: "SECOND", message: "The second was refused." }
];

let app: FastifyInstance;
let logged: string[];
let failure: Error;

beforeEach(() => {
    logged = [];
    const stream = { write: (line: string) => { logged.push(line); } };
    app = Fastify({ logger: { level: "error", stream } });
    app.get("/refuse", (_request, reply) => sendRefusal(reply, failure, REFUSALS));
});

describe("sendRefusal(reply, error, refusals)", () => {
    it("should answer the refusal of the type of the error, with the message written by the refusal", async () => {
        failure = new FirstError("because");

        const response = await app.inject({ method: "GET", url: "/refuse" });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ status: 400, error: "FIRST", message: "First: because" });
    });
    it("should answer a refusal whose message is a text, for the second type", async () => {
        failure = new SecondError();

        const response = await app.inject({ method: "GET", url: "/refuse" });

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({ status: 404, error: "SECOND", message: "The second was refused." });
    });
    it("should log nothing for a refusal", async () => {
        failure = new FirstError("because");

        await app.inject({ method: "GET", url: "/refuse" });

        expect(logged).toEqual([]);
    });
    it("should answer the standard 500, without the technical message, and log the error, for any other error", async () => {
        failure = new Error("SQLITE_BUSY: database is locked");

        const response = await app.inject({ method: "GET", url: "/refuse" });

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual({ status: 500, error: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred. Please try again later." });
        expect(logged.map(line => JSON.parse(line) as Record<string, unknown>)).toContainEqual(expect.objectContaining({ level: 50, err: expect.objectContaining({ message: "SQLITE_BUSY: database is locked" }) as unknown }));
    });
});
