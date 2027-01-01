import { NotFoundError } from "../common/not-found-error";
import { QuizId } from "../quizzes/quiz-id";
import { QuizRepository } from "../quizzes/quiz-repository.interface";
import { QuizSummaries, QuizSummary } from "./quiz-summaries.interface";

export class QuizRepositoryQuizSummaries implements QuizSummaries {
    constructor(private readonly repository: QuizRepository) {
    }

    summaryOf(quizId: QuizId): QuizSummary {
        const quiz = this.repository.getEvenHidden(quizId);
        if (quiz === undefined) {
            throw new NotFoundError();
        }
        return { name: quiz.name, question_count: quiz.question_ids.length };
    }
}
