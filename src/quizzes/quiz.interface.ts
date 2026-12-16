import { QuizId } from "./quiz-id";

export interface Quiz {
    id: QuizId;
    name: string;
    question_ids: string[];
    created_at: string;
    last_updated_at: string | null;
}
