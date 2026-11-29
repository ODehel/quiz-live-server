export interface QuizQuestion {
    id: string;
    title: string;
    time_limit: number;
    // The propositions A, B, C, D in that order; empty for a question that has none (a SPEED question).
    choices: string[];
    // The text of the right proposition, as the question stores it.
    correct_answer: string;
    points: number;
}

export interface QuizQuestions {
    // The question of the quiz at the given place in its order, the first being 0.
    // Throws NotFoundError when the quiz, that place or the question stored under it does not exist.
    questionAt(quizId: string, index: number): QuizQuestion;
}
