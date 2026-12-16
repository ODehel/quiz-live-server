import { NotFoundError } from "../common/not-found-error";
import { questionIdOf } from "../questions/question-id";
import { QuizId } from "../quizzes/quiz-id";
import { QuizQuestionOrderLookup } from "./quiz-question-order-lookup.interface";
import { QuizQuestion, QuizQuestions } from "./quiz-questions.interface";
import { StoredQuestionLookup } from "./stored-question-lookup.interface";

export class RepositoryQuizQuestions implements QuizQuestions {
    constructor(private readonly quizOrders: QuizQuestionOrderLookup, private readonly storedQuestions: StoredQuestionLookup) {
    }

    hasQuestionAt(quizId: QuizId, index: number): boolean {
        return this.questionIdAt(quizId, index) !== undefined;
    }

    questionAt(quizId: QuizId, index: number): QuizQuestion {
        const questionId = this.questionIdAt(quizId, index);
        const question = questionId === undefined ? undefined : this.storedQuestions.getById(questionId);
        if (question === undefined) {
            throw new NotFoundError();
        }
        return {
            id: questionIdOf(question.id), type: question.type, title: question.title, time_limit: question.time_limit, choices: question.type === "MCQ" ? question.choices : [],
            correct_answer: question.correct_answer, points: question.points, image_path: question.image_path, audio_path: question.audio_path
        };
    }

    // The id of the question at that place in the order of the quiz; undefined when the quiz or that place does not exist.
    private questionIdAt(quizId: QuizId, index: number): string | undefined {
        return this.quizOrders.getById(quizId)?.question_ids[index];
    }
}
