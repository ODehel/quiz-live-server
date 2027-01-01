import { QuestionId } from "../questions/question-id";
import { QuizId } from "../quizzes/quiz-id";

export interface PlayedQuizLookup {
    // The quiz of a game, even deleted since, reduced to the ids of its questions in their order; undefined when there is none.
    getEvenHidden(quizId: QuizId): { question_ids: QuestionId[] } | undefined;
}
