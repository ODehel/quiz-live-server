// The identifier of a question result as the pilot saves it: a string that the compiler tells apart from any other, erased at run time (made by questionResultIdOf, without any check).
export type QuestionResultId = string & { readonly __brand: "QuestionResultId" };

export function questionResultIdOf(value: string): QuestionResultId {
    return value as QuestionResultId;
}
