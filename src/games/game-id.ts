// The identifier of a game as the pilot reads it: a string that the compiler tells apart from any other, erased at run time (made by gameIdOf, without any check).
export type GameId = string & { readonly __brand: "GameId" };

export function gameIdOf(value: string): GameId {
    return value as GameId;
}
