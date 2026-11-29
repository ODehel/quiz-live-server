export interface QuizQuestion {
    title: string;
    time_limit: number;
}

export interface QuizQuestions {
    // The question of the quiz at the given place in its order, the first being 0.
    questionAt(quizId: string, index: number): QuizQuestion;
}
