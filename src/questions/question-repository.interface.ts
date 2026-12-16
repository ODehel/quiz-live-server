import { QuestionId } from "./question-id";
import { Question } from "./question.interface";

export interface QuestionRepository {
    insert(question: Question): void;
    getByTitle(title: string): Question | undefined;
    getAll(page: number, limit: number): Question[];
    getById(id: QuestionId): Question | undefined;
    count(): number;
    update(question: Question): void;
    delete(id: QuestionId): void;
}
