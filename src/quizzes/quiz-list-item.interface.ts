import { QuizId } from "./quiz-id";

export type QuestionType = "MCQ" | "SPEED";

export interface QuestionCount {
    level: number;
    type: QuestionType;
    count: number;
}

export interface QuestionSummary {
    total: number;
    by_level: Record<string, Record<QuestionType, number>>;
}

export interface QuizListItem {
    id: QuizId;
    name: string;
    created_at: string;
    last_updated_at: string | null;
    question_summary: QuestionSummary;
}
