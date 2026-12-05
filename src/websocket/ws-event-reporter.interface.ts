import { AnswerIgnoredReason, BuzzIgnoredReason } from "../games/game-pilot.interface";

export type IgnoredMessageReason = "invalid_message" | "unknown_type" | "not_permitted_for_role";

// A message of a buzzer that the game did not take: why, for which game and participant when they are known, and the subject of the buzzer.
interface IgnoredGameMessage<Reason> {
    reason: Reason;
    game_id: string | null;
    participant_order: number | null;
    sub: string;
}

export type IgnoredAnswer = IgnoredGameMessage<AnswerIgnoredReason>;

export type IgnoredBuzz = IgnoredGameMessage<BuzzIgnoredReason>;

export interface ReceivedBuzz {
    game_id: string;
    question_index: number;
    participant_order: number;
    time_ms: number;
}

export interface SavedScores {
    game_id: string;
    question_index: number;
    participants_count: number;
}

// A connection closed because it stopped answering pings: who it is, as the registry knows it, and the pings it left unanswered.
export interface HeartbeatTimeout {
    username: string;
    role: string;
    ip: string;
    missedPings: number;
}

// A warning sent to a client that its token expires soon: who it is, as the registry knows it, and the seconds it was told were left.
export interface TokenExpiringSoon {
    username: string;
    role: string;
    expiresIn: number;
}

// A token renewed on an open connection: who it is, as the registry knows it.
export interface TokenRefreshed {
    username: string;
    role: string;
}

// A connection closed because its token expired: who it is, as the registry knows it.
export interface ConnectionExpired {
    username: string;
    role: string;
}

export interface WsEventReporter {
    connected(clientIp: string): void;
    tokenExpired(clientIp: string): void;
    invalidToken(clientIp: string): void;
    authenticationTimeout(clientIp: string): void;
    serverFull(clientIp: string): void;
    internalError(clientIp: string): void;
    heartbeatTimeout(timeout: HeartbeatTimeout): void;
    tokenExpiringSoon(warning: TokenExpiringSoon): void;
    tokenRefreshed(refresh: TokenRefreshed): void;
    connectionExpired(expiry: ConnectionExpired): void;
    authenticated(summary: { buzzersConnected: number; adminConnected: boolean; buzzersMax: number }): void;
    disconnected(summary: { buzzersConnected: number; adminConnected: boolean; buzzersMax: number }): void;
    rateLimited(clientIp: string): void;
    messageIgnored(clientIp: string, reason: IgnoredMessageReason): void;
    answerIgnored(answer: IgnoredAnswer): void;
    buzzIgnored(buzz: IgnoredBuzz): void;
    buzzReceived(buzz: ReceivedBuzz): void;
    scoresSaved(scores: SavedScores): void;
}
