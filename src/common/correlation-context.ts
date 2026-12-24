import { AsyncLocalStorage } from "node:async_hooks";

// The correlation id of the WebSocket message being treated (US-022 CA-23, CA-24), carried through everything that treatment awaits.
const messageContext = new AsyncLocalStorage<string>();

// Runs the treatment of a message: every line of the journal written meanwhile, awaited work included, is given its id.
export function withCorrelationId<Result>(correlationId: string, treatment: () => Result): Result {
    return messageContext.run(correlationId, treatment);
}

// The id of the message being treated, or undefined outside any message: start-up, timers and connection events have none (CA-10).
export function currentCorrelationId(): string | undefined {
    return messageContext.getStore();
}

// Runs work outside any message: a timer set while a message is treated would otherwise inherit its id.
export function outsideAnyMessage<Result>(work: () => Result): Result {
    return messageContext.exit(work);
}
