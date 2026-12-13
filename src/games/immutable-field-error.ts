// The quiz id, which the creation sets and no update changes (US-010 CA-24, CA-41): the only immutable field of a game.
export class ImmutableFieldError extends Error {
    constructor() {
        super("quiz_id cannot be changed after creation.");
    }
}
