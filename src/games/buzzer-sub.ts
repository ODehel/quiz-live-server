// The subject of a buzzer as the pilot reads it: a string that the compiler tells apart from any other, erased at run time (made by buzzerSubOf, without any check).
export type BuzzerSub = string & { readonly __brand: "BuzzerSub" };

export function buzzerSubOf(value: string): BuzzerSub {
    return value as BuzzerSub;
}

// A buzzer that buzzes: its subject and its username.
export interface BuzzingBuzzer {
    sub: BuzzerSub;
    username: string;
}
