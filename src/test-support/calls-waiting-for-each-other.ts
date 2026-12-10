// A gate for the writes of a test disk: each call waits until the given number of calls is reached, then all of them go on together.
// Two uploads of a name at the same time thus both pass the check of the name before either inserts its row.
export function callsWaitingForEachOther(count: number): () => Promise<void> {
    const waiting: (() => void)[] = [];
    return () => new Promise<void>(resolve => {
        waiting.push(resolve);
        if (waiting.length === count) {
            waiting.forEach(release => release());
        }
    });
}
