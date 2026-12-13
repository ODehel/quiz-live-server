// The body of a PATCH of a game: what the client asks to change. The participants are what the body holds, judged by the service (CA-37 to CA-40).
export interface PatchGameInput {
    status?: string;
    participants?: unknown[];
}
