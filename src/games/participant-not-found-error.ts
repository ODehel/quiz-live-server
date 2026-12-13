// No participant of the game is at the order given (US-010 CA-38); the message names the order.
export class ParticipantNotFoundError extends Error {
    constructor(order: number) {
        super(`No participant found at order ${order} for this game.`);
    }
}
