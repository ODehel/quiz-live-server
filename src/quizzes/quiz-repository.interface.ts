import { QuizListItem } from "./quiz-list-item.interface";
import { Quiz } from "./quiz.interface";

export interface QuizRepository {
    insert(quiz: Quiz): void;
    isNameTaken(name: string): boolean;
    getById(id: string): Quiz | undefined;
    getAll(page: number, limit: number, name: string): QuizListItem[];
    count(name: string): number;
}
