// The identifier of a question as the pilot reads it: a string that the compiler tells apart from any other, erased at run time (made by questionIdOf, without any check).
export type QuestionId = string & { readonly __brand: "QuestionId" };

export function questionIdOf(value: string): QuestionId {
    return value as QuestionId;
}
