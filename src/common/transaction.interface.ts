export interface Transaction {
    // Runs the work and answers what it answers; every write made meanwhile is kept, or dropped when the work throws.
    run<T>(work: () => T): T;
}
