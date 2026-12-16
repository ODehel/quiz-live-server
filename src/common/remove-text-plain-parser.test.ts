import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { removeTextPlainParser } from "./remove-text-plain-parser";

describe("removeTextPlainParser", () => {
    it("removes the text/plain parser that Fastify gives by default", () => {
        const app = Fastify();
        expect(app.hasContentTypeParser("text/plain")).toBe(true);
        removeTextPlainParser(app);
        expect(app.hasContentTypeParser("text/plain")).toBe(false);
    });

    it("keeps the application/json parser", () => {
        const app = Fastify();
        removeTextPlainParser(app);
        expect(app.hasContentTypeParser("application/json")).toBe(true);
    });

    it("makes a text/plain body answer 415 instead of 400", async () => {
        const refused = Fastify();
        removeTextPlainParser(refused);
        refused.post("/", async () => ({ ok: true }));
        const kept = Fastify();
        kept.post("/", async () => ({ ok: true }));
        const request = { method: "POST", url: "/", headers: { "content-type": "text/plain" }, payload: "x" } as const;
        expect((await refused.inject(request)).statusCode).toBe(415);
        expect((await kept.inject(request)).statusCode).toBe(200);
    });
});
