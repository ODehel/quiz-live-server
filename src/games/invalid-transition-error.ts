export class InvalidTransitionError extends Error {
    constructor(_current: string, _target: string) {
        super("");
    }
}
