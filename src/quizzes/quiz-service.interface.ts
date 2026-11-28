import { CreatedQuiz } from "./created-quiz.interface";
import { CreateQuizInput } from "./create-quiz-input.interface";

export interface QuizService {
    createQuiz(input: CreateQuizInput): CreatedQuiz;
}
