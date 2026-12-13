import { QuizRepository } from "../quizzes/quiz-repository.interface";
import { QuestionAnswerLookup } from "./question-answer-lookup.interface";
import { QuestionUsage } from "./question-usage.interface";

export class RepositoriesQuestionUsage implements QuestionUsage {
    constructor(private readonly quizRepository: QuizRepository, private readonly answerLookup: QuestionAnswerLookup) {
    }

    isInQuiz(questionId: string): boolean {
        return this.quizRepository.containsQuestion(questionId);
    }

    hasAnswers(questionId: string): boolean {
        return this.answerLookup.hasAnswerFor(questionId);
    }
}
