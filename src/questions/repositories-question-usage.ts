import { GameRepository } from "../games/game-repository.interface";
import { QuizRepository } from "../quizzes/quiz-repository.interface";
import { QuestionUsage } from "./question-usage.interface";

export class RepositoriesQuestionUsage implements QuestionUsage {
    constructor(private readonly quizRepository: QuizRepository, private readonly gameRepository: GameRepository) {
    }

    isInQuiz(questionId: string): boolean {
        return this.quizRepository.containsQuestion(questionId);
    }

    hasAnswers(questionId: string): boolean {
        return this.gameRepository.hasAnswerFor(questionId);
    }
}
