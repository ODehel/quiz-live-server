import { Quiz } from "./quiz.interface";

export interface QuizRepository {
    insert(quiz: Quiz): void;
    isNameTaken(name: string): boolean;
    getById(id: string): Quiz | undefined;
}
