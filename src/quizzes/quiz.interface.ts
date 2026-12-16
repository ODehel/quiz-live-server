import { QuestionId } from "../questions/question-id";
import { QuizId } from "./quiz-id";

export interface Quiz {
    id: QuizId;
    name: string;
    question_ids: QuestionId[];
    created_at: string;
    last_updated_at: string | null;
}
