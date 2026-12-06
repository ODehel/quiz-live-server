export interface QuizSummary {
    name: string;
    question_count: number;
}

export interface QuizSummaries {
    // The name and the number of questions of the quiz. Throws NotFoundError when the quiz does not exist.
    summaryOf(quizId: string): QuizSummary;
}
