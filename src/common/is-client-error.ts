import { FastifyError } from "fastify";

// The native answers of Fastify (decision #198) and the 429 of the rate limit are client errors: the rate limit throws its status as `status`, Fastify as `statusCode`.
export function isClientError(error: FastifyError): boolean {
    const status = (error as { status?: number }).status ?? error.statusCode;
    return status !== undefined && status >= 400 && status < 500;
}
