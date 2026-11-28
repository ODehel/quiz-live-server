import { Quiz } from "./quiz.interface";

export interface QuizRepository {
    insert(quiz: Quiz): void;
    isNameTaken(name: string): boolean;
}
