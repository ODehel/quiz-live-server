import { INVALID_BODY, UNKNOWN_FIELDS, VALIDATION_ERROR } from "./error-codes";
import { ErrorBody } from "./send-error-body";

export interface BodyField {
    name: string;
    expected: string;
    accepts: (value: unknown) => boolean;
    // An optional field is judged for its type when it is there, and is never missing: the caller judges its absence after the unknown fields.
    optional?: boolean;
}

// A field that is absent or null is not mistyped: it is missing.
export function isPresent(value: unknown): boolean {
    return value !== undefined && value !== null;
}

export function isJsonObject(body: unknown): body is Record<string, unknown> {
    return typeof body === 'object' && body !== null && !Array.isArray(body);
}

function refusal(error: string, message: string): ErrorBody {
    return { status: 400, error, message };
}

// The first refusal of a creation body, in the order of decisions #10 and #101: not an object, a mistyped field, a missing field, an unknown field.
export function findBodyRefusal(body: unknown, label: string, fields: BodyField[]): ErrorBody | undefined {
    if (!isJsonObject(body)) {
        return refusal(INVALID_BODY, 'Request body must be a JSON object.');
    }
    const mistyped = fields.find(field => isPresent(body[field.name]) && !field.accepts(body[field.name]));
    if (mistyped !== undefined) {
        return refusal(VALIDATION_ERROR, `${label} ${mistyped.name} must be ${mistyped.expected}.`);
    }
    const missing = fields.find(field => field.optional !== true && !isPresent(body[field.name]));
    if (missing !== undefined) {
        return refusal(VALIDATION_ERROR, `${label} ${missing.name} is required.`);
    }
    const unknownFields = Object.keys(body).filter(key => !fields.some(field => field.name === key));
    return unknownFields.length > 0 ? refusal(UNKNOWN_FIELDS, `Unknown field(s): ${unknownFields.join(', ')}.`) : undefined;
}
