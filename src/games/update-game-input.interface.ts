// The body of an update of a game: what the client asks to change. The status is any string, the participants the names of the list (judged by the service).
export interface UpdateGameInput {
    status?: string;
    participants?: string[];
}
