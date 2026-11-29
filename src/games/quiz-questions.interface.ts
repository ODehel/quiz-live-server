export interface QuizQuestion {
    title: string;
    time_limit: number;
}

export interface QuizQuestions {
    // The question of the quiz at the given place in its order, the first being 0.
    // Throws NotFoundError when the quiz, that place or the question stored under it does not exist.
    questionAt(quizId: string, index: number): QuizQuestion;
}
