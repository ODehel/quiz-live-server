// The body of an update of a game: what the client asks to change; the quiz id, if given, must be that of the game. The status is any string, the participants the names of the list (judged by the service).
export interface UpdateGameInput {
    quiz_id?: string;
    status?: string;
    participants?: string[];
}
