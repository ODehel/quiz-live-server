import { QuestionAnswerLookup } from "./question-answer-lookup.interface";
import { QuestionUsage } from "./question-usage.interface";
import { QuizQuestionLookup } from "./quiz-question-lookup.interface";

export class RepositoriesQuestionUsage implements QuestionUsage {
    constructor(private readonly quizLookup: QuizQuestionLookup, private readonly answerLookup: QuestionAnswerLookup) {
    }

    isInQuiz(questionId: string): boolean {
        return this.quizLookup.containsQuestion(questionId);
    }

    hasAnswers(questionId: string): boolean {
        return this.answerLookup.hasAnswerFor(questionId);
    }
}
