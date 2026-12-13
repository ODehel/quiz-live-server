// A field that the creation sets and that no update changes (US-010 CA-24); the message names the field.
export class ImmutableFieldError extends Error {
    constructor(field: string) {
        super(`${field} cannot be changed after creation.`);
    }
}
