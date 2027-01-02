import { ActiveGameQuestions } from "./active-game-questions.interface";
import { QuestionId } from "./question-id";
import { QuestionAnswerLookup } from "./question-answer-lookup.interface";
import { QuestionUsage } from "./question-usage.interface";
import { QuizQuestionLookup } from "./quiz-question-lookup.interface";

export class RepositoriesQuestionUsage implements QuestionUsage {
    constructor(private readonly quizLookup: QuizQuestionLookup, private readonly gameLookup: QuestionAnswerLookup & ActiveGameQuestions) {
    }

    isInQuiz(questionId: QuestionId): boolean {
        return this.quizLookup.containsQuestion(questionId);
    }

    wasPlayed(questionId: QuestionId): boolean {
        return this.gameLookup.hasAnswerFor(questionId) || this.quizLookup.isInHiddenQuiz(questionId);
    }

    isInActiveGame(questionId: QuestionId): boolean {
        return this.gameLookup.isInActiveGame(questionId);
    }
}
