// The identifier of a quiz, as the quizzes, the games and the pilot read it: a string that the compiler tells apart from any other, erased at run time (made by quizIdOf, without any check).
export type QuizId = string & { readonly __brand: "QuizId" };

export function quizIdOf(value: string): QuizId {
    return value as QuizId;
}
