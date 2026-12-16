import { QuestionId } from "../questions/question-id";
import { QuizId } from "../quizzes/quiz-id";

export interface QuizQuestionOrderLookup {
    // The quiz stored under the id, reduced to the ids of its questions in their order; undefined when there is none.
    getById(quizId: QuizId): { question_ids: QuestionId[] } | undefined;
}
