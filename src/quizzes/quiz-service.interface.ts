import { Pagination } from "../common/pagination.interface";
import { CreatedQuiz } from "./created-quiz.interface";
import { CreateQuizInput } from "./create-quiz-input.interface";
import { QuizListItem } from "./quiz-list-item.interface";
import { Quiz } from "./quiz.interface";

export interface QuizService {
    createQuiz(input: CreateQuizInput): CreatedQuiz;
    updateQuiz(id: string, input: CreateQuizInput): CreatedQuiz;
    getQuizById(id: string): Quiz;
    getAll(page: number, limit: number, name: string): Pagination<QuizListItem>;
}
