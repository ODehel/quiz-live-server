import { Pagination } from "../common/pagination.interface";
import { CreatedQuiz } from "./created-quiz.interface";
import { CreateQuizInput } from "./create-quiz-input.interface";
import { QuizListItem } from "./quiz-list-item.interface";
import { QuizId } from "./quiz-id";
import { Quiz } from "./quiz.interface";

export interface QuizService {
    createQuiz(input: CreateQuizInput): CreatedQuiz;
    updateQuiz(id: QuizId, input: CreateQuizInput): CreatedQuiz;
    // Removes the quiz, its links to its questions and its finished games.
    deleteQuiz(id: QuizId): void;
    getQuizById(id: QuizId): Quiz;
    getAll(page: number, limit: number, name: string): Pagination<QuizListItem>;
}
