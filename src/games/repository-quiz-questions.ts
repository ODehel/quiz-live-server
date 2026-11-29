import { QuestionRepository } from "../questions/question-repository.interface";
import { QuizRepository } from "../quizzes/quiz-repository.interface";
import { QuizQuestion, QuizQuestions } from "./quiz-questions.interface";

export class RepositoryQuizQuestions implements QuizQuestions {
    constructor(_quizRepository: QuizRepository, _questionRepository: QuestionRepository) {
    }

    questionAt(_quizId: string, _index: number): QuizQuestion {
        return { title: "", time_limit: 0 };
    }
}
