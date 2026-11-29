export interface ActiveGame {
    id: string;
    quiz_id: string;
    status: string;
    current_question_index: number;
}

export interface GamePilotRepository {
    // The one game whose status is neither COMPLETED nor IN_ERROR; undefined when there is none.
    getActive(): ActiveGame | undefined;
    transition(id: string, status: string, updatedAt: string): void;
}
