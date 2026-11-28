import Fastify, { FastifyInstance, LightMyRequestResponse } from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";
import quizRoute from "./quiz-route";
import { QuizService } from "./quiz-service.interface";
import { CreatedQuiz } from "./created-quiz.interface";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { TokenValidator } from "../authentication/token-validator.interface";
import { TokenDecoder } from "../authentication/token-decoder.interface";
import { UserRole } from "../users/user-role";

const QUESTION_IDS = Array.from({ length: 10 }, (_, index) => `019d6c17-1c08-7161-9358-fe4a116fb3${String(index).padStart(2, "0")}`);
const CREATED: CreatedQuiz = { id: "019d92d2-e1f6-7d05-9803-3948dbc4c416", name: "Culture générale", question_count: 10, created_at: "2026-11-28T10:00:00.000Z", last_updated_at: null };

let app: FastifyInstance;
let quizService: QuizService;
let tokenValidator: TokenValidator;
let tokenDecoder: TokenDecoder;

beforeEach(() => {
    quizService = { createQuiz: vi.fn().mockReturnValue(CREATED) };
    tokenValidator = { validateToken: vi.fn().mockReturnValue(true), inspectToken: vi.fn() };
    tokenDecoder = { decode: vi.fn().mockReturnValue({ role: UserRole.ADMIN }) };
    app = Fastify();
    app.register(quizRoute, { quizService, tokenValidator, tokenDecoder, middleware: async () => { } });
});

function postQuiz(payload: string): Promise<LightMyRequestResponse> {
    return app.inject({ method: "POST", url: "/api/v1/quizzes", headers: { "content-type": "application/json" }, payload });
}

describe("US-008/CA-1 - Create a quiz", () => {
    it("should answer 201 with the quiz created by the service", async () => {
        const response = await postQuiz(JSON.stringify({ name: "Culture générale", question_ids: QUESTION_IDS }));

        expect(response.statusCode).toBe(201);
        expect(response.json()).toEqual(CREATED);
    });
    it("should hand the name and the question ids of the body to the service", async () => {
        await postQuiz(JSON.stringify({ name: "Culture générale", question_ids: QUESTION_IDS }));

        expect(quizService.createQuiz).toHaveBeenCalledExactlyOnceWith({ name: "Culture générale", question_ids: QUESTION_IDS });
    });
});
