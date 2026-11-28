export interface Participant {
    order: number;
    name: string;
}

export interface Game {
    id: string;
    quiz_id: string;
    status: string;
    created_at: string;
    last_updated_at: string | null;
    participants: Participant[];
}
