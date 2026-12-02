import Fastify, { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import healthRoute from "./health-route";

// US-020, points de vigilance: an unexpected error of the handler exposes no technical detail and is logged.
const TECHNICAL_MESSAGE = "clock failure at /etc/secret-path";
const STANDARD_BODY = { status: 500, error: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred. Please try again later." };

describe("US-020 - an unexpected error of the health check", () => {
    let app: FastifyInstance;
    let logLines: string[];
    beforeEach(async () => {
        logLines = [];
        app = Fastify({ logger: { level: "error", stream: { write: (line: string) => { logLines.push(line); } } } });
        const failing = () => { throw new Error(TECHNICAL_MESSAGE); };
        await app.register(healthRoute, { clock: { now: failing }, uptime: { seconds: () => 1 }, version: "1.0.0" });
    });
    afterEach(async () => {
        await app.close();
    });
    it("answers the standard 500 body, without any technical detail", async () => {
        const response = await app.inject({ method: "GET", url: "/api/v1/health" });
        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual(STANDARD_BODY);
        expect(response.body).not.toContain(TECHNICAL_MESSAGE);
    });
    it("logs the error with its technical message at error level", async () => {
        await app.inject({ method: "GET", url: "/api/v1/health" });
        const logs = logLines.map(line => JSON.parse(line) as { level: number, err?: { message?: string } });
        expect(logs.some(line => line.level === 50 && line.err?.message === TECHNICAL_MESSAGE)).toBe(true);
    });
});
