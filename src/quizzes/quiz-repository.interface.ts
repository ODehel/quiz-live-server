import { QuizListItem } from "./quiz-list-item.interface";
import { Quiz } from "./quiz.interface";

export interface QuizRepository {
    insert(quiz: Quiz): void;
    // Replaces the name, the last update date and the ordered questions of the stored quiz, all or nothing.
    update(quiz: Quiz): void;
    // Removes the quiz and its links to its questions, all or nothing; the questions stay.
    delete(id: string): void;
    // Whether a quiz other than the one given holds the name, whatever the case of its ASCII letters.
    isNameTaken(name: string, exceptQuizId: string): boolean;
    getById(id: string): Quiz | undefined;
    getAll(page: number, limit: number, name: string): QuizListItem[];
    // Whether at least one quiz holds the question.
    containsQuestion(questionId: string): boolean;
    count(name: string): number;
}
