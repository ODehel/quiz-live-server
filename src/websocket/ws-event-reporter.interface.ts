import { AnnouncedMedia, AnswerIgnoredReason, BuzzIgnoredReason } from "../games/game-pilot.interface";
import { GameStatus } from "../games/game-status.interface";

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

// A game put in IN_ERROR because a write failed every attempt: the game, and the technical cause of the last failure.
export interface GameInErrorReport {
    game_id: string;
    cause: string;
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

// Who a connection is, as the registry knows it: what is reported when its token is renewed (tokenRefreshed) or when its token expired and closed it (connectionExpired).
export interface ClientIdentity {
    username: string;
    role: string;
}

// Who a connection is and where it comes from: what the lines of the connections of the journal name (US-022 CA-36 to CA-38).
export interface ConnectedClient extends ClientIdentity {
    ip: string;
}

// The connections after an arrival or a departure.
export interface ConnectionsSummary {
    buzzersConnected: number;
    adminConnected: boolean;
    buzzersMax: number;
}

// A connection that ended: who it was, the code of its closing (1005 when the client closed without one, 1006 when the connection dropped without a goodbye) and the connections left.
export interface ClosedConnection extends ConnectedClient, ConnectionsSummary {
    closeCode: number;
}

// A renewal of the token that the hub refused: who asked, and why (TOKEN_MISMATCH, TOKEN_EXPIRED or TOKEN_INVALID); never the token.
export interface RefusedRenewal extends ClientIdentity {
    reason: string;
}

// A warning sent to a client that its token expires soon: who it is, and the seconds it was told were left.
export interface TokenExpiringSoon extends ClientIdentity {
    expiresIn: number;
}

// A game state sync sent to a client (US-019 CA-24): the game it names and its status.
export interface SentGameStateSync {
    game_id: string;
    status: GameStatus;
}

// A game resumption (game_resumed) sent to a buzzer (US-019 CA-25): the game it names and the username of the buzzer.
export interface SentGameResumption {
    game_id: string;
    username: string;
}

// The intermediate ranking that the admin asked for: the game, its status and the number of participants ranked.
export interface RequestedIntermediateRanking {
    game_id: string;
    game_status: GameStatus;
    ranking_size: number;
}

// A system sound played by the server on its own (US-018): which one, and how it was triggered.
export interface SystemSoundTrigger {
    sound_id: string;
    trigger: "auto" | "manual";
}

export interface SentSystemSound extends SystemSoundTrigger {
    targets_reached: number;
}

// A recipient that a message of a broadcast could not be sent to: the type of the message, the username of the recipient (the admin's own, as the registry knows it) and what the socket threw.
export interface FailedBroadcast {
    message_type: string;
    username: string;
    error: string;
}

// A buzzer that a system sound could not be sent to: the sound, the buzzer and what the socket threw.
export interface FailedSystemSound {
    sound_id: string;
    username: string;
    error: string;
}

// A buzzer that the master named for a sound, and that is not connected: the sound and the username.
export interface UnreachedSystemSoundTarget {
    sound_id: string;
    username: string;
}

// The media of the question to come that the master had sent (US-016/CA-52): the index of the question, the media and the number of buzzers sent it.
export interface SentQuestionMedia {
    question_index: number;
    media: AnnouncedMedia;
    targets_reached: number;
}

// A jingle that the master had played (US-017/CA-30): the jingle, the distinct usernames asked for (0 for every buzzer) and the buzzers sent it.
export interface PlayedSound {
    sound_id: string;
    targets_requested: number;
    targets_reached: number;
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
    tokenRefreshed(refresh: ClientIdentity): void;
    connectionExpired(expiry: ClientIdentity): void;
    authenticated(arrival: ConnectedClient & ConnectionsSummary): void;
    disconnected(departure: ClosedConnection): void;
    // The connection replaced by a newer one: its username and role, and the IP of the newer one.
    sessionReplaced(replaced: ConnectedClient): void;
    tokenRefreshFailed(refusal: RefusedRenewal): void;
    rateLimited(clientIp: string): void;
    messageIgnored(clientIp: string, reason: IgnoredMessageReason): void;
    answerIgnored(answer: IgnoredAnswer): void;
    buzzIgnored(buzz: IgnoredBuzz): void;
    buzzReceived(buzz: ReceivedBuzz): void;
    scoresSaved(scores: SavedScores): void;
    intermediateRankingRequested(ranking: RequestedIntermediateRanking): void;
    gameStateSyncSent(sync: SentGameStateSync): void;
    systemSoundSent(sound: SentSystemSound): void;
    systemSoundNoTargets(sound: SystemSoundTrigger): void;
    systemSoundSendFailed(failure: FailedSystemSound): void;
    systemSoundTargetNotConnected(target: UnreachedSystemSoundTarget): void;
    questionMediaSent(media: SentQuestionMedia): void;
    soundPlayed(sound: PlayedSound): void;
    soundNoTargets(sound: { sound_id: string }): void;
    soundTargetNotConnected(target: UnreachedSystemSoundTarget): void;
    soundSendFailed(failure: FailedSystemSound): void;
    broadcastSendFailed(failure: FailedBroadcast): void;
    gameResumedSent(resumption: SentGameResumption): void;
    gameInError(failure: GameInErrorReport): void;
}
