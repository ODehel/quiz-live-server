export interface Quiz {
    id: string;
    name: string;
    question_ids: string[];
    created_at: string;
    last_updated_at: string | null;
}
