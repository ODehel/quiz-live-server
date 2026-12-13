// The body of a PATCH of a game: what the client asks to change; the quiz id, if given, must be that of the game (CA-41). The participants are what the body
// holds, judged by the service (CA-37 to CA-40).
export interface PatchGameInput {
    quiz_id?: string;
    status?: string;
    participants?: unknown[];
}
