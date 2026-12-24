// A wait that holds the caller: for the write that is tried again, which has no turn of the event loop to give up between two attempts.
export interface Pause {
    for(delayMs: number): void;
}
