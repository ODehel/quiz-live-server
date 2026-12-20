// The order of a participant of a game as the pilot reads it: a number that the compiler tells apart from any other, erased at run time (made by participantOrderOf, without any check).
export type ParticipantOrder = number & { readonly __brand: "ParticipantOrder" };

export function participantOrderOf(value: number): ParticipantOrder {
    return value as ParticipantOrder;
}
