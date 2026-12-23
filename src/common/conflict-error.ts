import { CONFLICT_ERROR } from "./error-codes";

export class ConflictError extends Error {
    constructor() {
        super(CONFLICT_ERROR);
    }
}
