export interface ConnectedBuzzer {
    sub: string;
    username: string;
}

export interface ConnectedBuzzers {
    // The buzzers connected now, the first connected first.
    inConnectionOrder(): ConnectedBuzzer[];
}
