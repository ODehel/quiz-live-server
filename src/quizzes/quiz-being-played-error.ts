// The quiz cannot be updated: the active game reads its questions at every step (US-008 CA-35a).
export class QuizBeingPlayedError extends Error {
}
