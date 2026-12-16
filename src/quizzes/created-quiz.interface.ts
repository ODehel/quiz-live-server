import { QuizId } from "./quiz-id";

export interface CreatedQuiz {
    id: QuizId;
    name: string;
    question_count: number;
    created_at: string;
    last_updated_at: string | null;
}
