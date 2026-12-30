import { CancelHandle } from "../common/scheduler.interface";

// The timer of the question open now, which belongs to the game and not to a connection: the WebSocket route starts and cancels it, and the deletion of the game
// cancels it too, so that nothing more is sent for a game that is gone.
export class QuestionTimer {
    private running: CancelHandle | undefined;

    // The timer of the question that opens, which takes the place of the one before (that one ended, or was cancelled).
    start(timer: CancelHandle): void {
        this.running = timer;
    }

    // Cancelling a timer that is over or already cancelled does nothing.
    cancel(): void {
        this.running?.cancel();
    }
}
