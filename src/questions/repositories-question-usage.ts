import { QuizRepository } from "../quizzes/quiz-repository.interface";
import { QuestionAnswers } from "./question-answers.interface";
import { QuestionUsage } from "./question-usage.interface";

export class RepositoriesQuestionUsage implements QuestionUsage {
    constructor(private readonly quizRepository: QuizRepository, private readonly questionAnswers: QuestionAnswers) {
    }

    isInQuiz(questionId: string): boolean {
        return this.quizRepository.containsQuestion(questionId);
    }

    hasAnswers(questionId: string): boolean {
        return this.questionAnswers.hasAnswerFor(questionId);
    }
}
