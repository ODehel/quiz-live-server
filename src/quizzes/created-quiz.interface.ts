export interface CreatedQuiz {
    id: string;
    name: string;
    question_count: number;
    created_at: string;
    last_updated_at: string | null;
}
