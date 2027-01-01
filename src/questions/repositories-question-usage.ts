import { QuestionId } from "./question-id";
import { QuestionAnswerLookup } from "./question-answer-lookup.interface";
import { QuestionUsage } from "./question-usage.interface";
import { QuizQuestionLookup } from "./quiz-question-lookup.interface";

export class RepositoriesQuestionUsage implements QuestionUsage {
    constructor(private readonly quizLookup: QuizQuestionLookup, private readonly answerLookup: QuestionAnswerLookup) {
    }

    isInQuiz(questionId: QuestionId): boolean {
        return this.quizLookup.containsQuestion(questionId);
    }

    wasPlayed(questionId: QuestionId): boolean {
        return this.answerLookup.hasAnswerFor(questionId) || this.quizLookup.isInHiddenQuiz(questionId);
    }
}
