import { Pagination } from "../common/pagination.interface";
import { CreatedQuiz } from "./created-quiz.interface";
import { CreateQuizInput } from "./create-quiz-input.interface";
import { QuizListItem } from "./quiz-list-item.interface";

export interface QuizService {
    createQuiz(input: CreateQuizInput): CreatedQuiz;
    getAll(page: number, limit: number, name: string): Pagination<QuizListItem>;
}
