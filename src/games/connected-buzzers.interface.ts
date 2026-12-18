import { BuzzerSub } from "./buzzer-sub";

export interface ConnectedBuzzer {
    sub: BuzzerSub;
    username: string;
}

export interface ConnectedBuzzers {
    // The buzzers connected now, the first connected first.
    inConnectionOrder(): ConnectedBuzzer[];
}
