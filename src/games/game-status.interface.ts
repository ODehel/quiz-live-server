export type GameStatus =
    | "PENDING"
    | "OPEN"
    | "QUESTION_TITLE"
    | "QUESTION_OPEN"
    | "QUESTION_BUZZED"
    | "QUESTION_CLOSED"
    | "COMPLETED"
    | "IN_ERROR";

// The statuses that a transition alone sets: the others come with the game created, its buzzers, the index of its question or the results saved.
export type TransitionTarget = Exclude<GameStatus, "PENDING" | "OPEN" | "QUESTION_CLOSED">;
