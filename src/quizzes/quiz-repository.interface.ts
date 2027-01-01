import { QuizId } from "./quiz-id";
import { QuizListItem } from "./quiz-list-item.interface";
import { Quiz } from "./quiz.interface";

export interface QuizRepository {
    insert(quiz: Quiz): void;
    // Replaces the name, the last update date and the ordered questions of the stored quiz, all or nothing.
    update(quiz: Quiz): void;
    // Removes the quiz and its links to its questions, all or nothing; the questions stay.
    delete(id: QuizId): void;
    // Takes the quiz out of every read below but getEvenHidden and isInHiddenQuiz, and frees its name; its content is kept for the games that played it.
    hide(id: QuizId): void;
    // Removes a hidden quiz as delete does; a quiz that is not hidden is kept.
    purgeHidden(id: QuizId): void;
    // Whether a quiz other than the one given holds the name, whatever the case of its ASCII letters.
    isNameTaken(name: string, exceptQuizId: QuizId): boolean;
    getById(id: QuizId): Quiz | undefined;
    // The quiz, hidden or not, with the name it had when it was hidden.
    getEvenHidden(id: QuizId): Quiz | undefined;
    getAll(page: number, limit: number, name: string): QuizListItem[];
    // Whether at least one quiz holds the question.
    containsQuestion(questionId: string): boolean;
    // Whether at least one hidden quiz holds the question.
    isInHiddenQuiz(questionId: string): boolean;
    count(name: string): number;
}
