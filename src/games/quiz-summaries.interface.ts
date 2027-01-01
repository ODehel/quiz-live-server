import { QuizId } from "../quizzes/quiz-id";

export interface QuizSummary {
    name: string;
    question_count: number;
}

export interface QuizSummaries {
    // The name and the number of questions of the quiz, even deleted since if a game of it is kept. Throws NotFoundError when the quiz does not exist.
    summaryOf(quizId: QuizId): QuizSummary;
}
