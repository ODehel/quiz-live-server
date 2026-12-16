import { QuizId } from "../quizzes/quiz-id";
import { QuestionId } from "../questions/question-id";

export interface QuizQuestion {
    id: QuestionId;
    type: "MCQ" | "SPEED";
    title: string;
    time_limit: number;
    // The propositions A, B, C, D in that order; empty for a question that has none (a SPEED question).
    choices: string[];
    // The text of the right proposition, as the question stores it.
    correct_answer: string;
    points: number;
    // The paths of the files of its image and of its sound as the question stores them (US-016), null when it has none.
    image_path: string | null;
    audio_path: string | null;
}

export interface QuizQuestions {
    // Whether the quiz has a question at the given place in its order; false when the quiz does not exist.
    hasQuestionAt(quizId: QuizId, index: number): boolean;
    // The question of the quiz at the given place in its order, the first being 0.
    // Throws NotFoundError when the quiz, that place or the question stored under it does not exist.
    questionAt(quizId: QuizId, index: number): QuizQuestion;
}
