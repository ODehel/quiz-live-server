import { QuestionId } from "../questions/question-id";
import { QuizQuestion } from "./quiz-questions.interface";

// What a question stores of what a game reads: a SPEED question has no propositions.
type StoredQuestion = Omit<QuizQuestion, "type" | "choices"> & ({ type: "MCQ"; choices: string[] } | { type: "SPEED" });

export interface StoredQuestionLookup {
    // The question stored under the id; undefined when there is none.
    getById(questionId: QuestionId): StoredQuestion | undefined;
}
