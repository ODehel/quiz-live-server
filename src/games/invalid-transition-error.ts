export class InvalidTransitionError extends Error {
    constructor(current: string, target: string) {
        super(`Cannot transition from ${current} to ${target}.`);
    }
}
