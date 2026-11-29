interface StartedParticipant {
    order: number;
    name: string;
    buzzer_username: string | null;
}

export interface StartedGame {
    id: string;
    quiz_id: string;
    status: string;
    created_at: string;
    last_updated_at: string | null;
    participants: StartedParticipant[];
}
