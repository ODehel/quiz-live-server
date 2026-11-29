import { AnswerIgnoredReason } from "../games/game-pilot.interface";

export type IgnoredMessageReason = "invalid_message" | "unknown_type" | "not_permitted_for_role";

export interface IgnoredAnswer {
    reason: AnswerIgnoredReason;
    game_id: string | null;
    participant_order: number | null;
    sub: string;
}

export interface SavedScores {
    game_id: string;
    question_index: number;
    participants_count: number;
}

export interface WsEventReporter {
    connected(clientIp: string): void;
    tokenExpired(clientIp: string): void;
    invalidToken(clientIp: string): void;
    authenticationTimeout(clientIp: string): void;
    serverFull(clientIp: string): void;
    internalError(clientIp: string): void;
    authenticated(summary: { buzzersConnected: number; adminConnected: boolean; buzzersMax: number }): void;
    disconnected(summary: { buzzersConnected: number; adminConnected: boolean; buzzersMax: number }): void;
    rateLimited(clientIp: string): void;
    messageIgnored(clientIp: string, reason: IgnoredMessageReason): void;
    answerIgnored(answer: IgnoredAnswer): void;
    scoresSaved(scores: SavedScores): void;
}
