import { expect } from "vitest";

// The standard 500 of the hub (decision #34) with the correlation id of the request (US-022 CA-19): its value is the one of the header X-Correlation-Id
// on the assembled hub, proved in src/http-journal.test.ts.
export const INTERNAL_ERROR_BODY = {
    status: 500,
    error: "INTERNAL_SERVER_ERROR",
    message: "An unexpected error occurred. Please try again later.",
    correlation_id: expect.any(String) as unknown
};
