import { ClientIdentity, ClosedConnection, ConnectedClient, ConnectionsSummary, RefusedRenewal, FailedBroadcast, GameInErrorReport, FailedSystemSound, HeartbeatTimeout, IgnoredAnswer, IgnoredBuzz, IgnoredMessageReason, PlayedSound, ReceivedBuzz, RequestedIntermediateRanking, SavedScores, SentGameResumption, SentGameStateSync, SentQuestionMedia, SentSystemSound, SystemSoundTrigger, TokenExpiringSoon, UnreachedSystemSoundTarget, WsEventReporter } from "./ws-event-reporter.interface";
import pino from 'pino';
import { currentCorrelationId } from "../common/correlation-context";

type Journal = Pick<pino.Logger, 'info' | 'warn' | 'error'>;

// A line written while a message is treated carries the correlation id of that message; any other line is written as it is.
function withMessageId(line: object): object {
    const correlationId = currentCorrelationId();
    return correlationId === undefined ? line : { ...line, correlation_id: correlationId };
}

function journalOf(logger: Journal): Journal {
    return {
        info: (line: object) => logger.info(withMessageId(line)),
        warn: (line: object) => logger.warn(withMessageId(line)),
        error: (line: object) => logger.error(withMessageId(line))
    };
}

function summaryLine(summary: ConnectionsSummary): object {
    return { buzzers_connected: summary.buzzersConnected, buzzers_max: summary.buzzersMax, admin_connected: summary.adminConnected ? 1 : 0 };
}

export class PinoWsEventReporter implements WsEventReporter {
    private logger: Journal;

    constructor(logger: Journal) {
        this.logger = journalOf(logger);
    }

    connected(clientIp: string): void {
        this.logger.info({ event: "WEBSOCKET_CONNECTED", ip: clientIp });
    }

    tokenExpired(clientIp: string): void {
        this.reportAuthFailure("Token expired.", clientIp);
    }

    invalidToken(clientIp: string): void {
        this.reportAuthFailure("Invalid token.", clientIp);
    }

    authenticationTimeout(clientIp: string): void {
        this.reportAuthFailure("Authentication timeout.", clientIp);
    }

    serverFull(clientIp: string): void {
        this.logger.info({ event: "WEBSOCKET_SERVER_FULL", ip: clientIp });
    }

    internalError(clientIp: string): void {
        this.logger.error({ event: "WEBSOCKET_INTERNAL_ERROR", ip: clientIp });
    }

    heartbeatTimeout(timeout: HeartbeatTimeout): void {
        this.logger.warn({ event: "WEBSOCKET_HEARTBEAT_TIMEOUT", username: timeout.username, role: timeout.role, ip: timeout.ip, missed_pings: timeout.missedPings });
    }

    tokenExpiringSoon(warning: TokenExpiringSoon): void {
        this.logger.info({ event: "WEBSOCKET_TOKEN_EXPIRING_SOON", username: warning.username, role: warning.role, expires_in: warning.expiresIn });
    }

    tokenRefreshed(refresh: ClientIdentity): void {
        this.logger.info({ event: "WEBSOCKET_TOKEN_REFRESHED", username: refresh.username, role: refresh.role });
    }

    connectionExpired(expiry: ClientIdentity): void {
        this.logger.warn({ event: "WEBSOCKET_TOKEN_EXPIRED", username: expiry.username, role: expiry.role });
    }

    authenticated(arrival: ConnectedClient & ConnectionsSummary): void {
        this.logger.info({ event: "WEBSOCKET_AUTHENTICATED", username: arrival.username, role: arrival.role, ip: arrival.ip, ...summaryLine(arrival) });
    }

    disconnected(departure: ClosedConnection): void {
        this.logger.info({ event: "WEBSOCKET_DISCONNECTED", username: departure.username, role: departure.role, ip: departure.ip, close_code: departure.closeCode, ...summaryLine(departure) });
    }

    sessionReplaced(replaced: ConnectedClient): void {
        this.logger.info({ event: "WEBSOCKET_SESSION_REPLACED", username: replaced.username, role: replaced.role, ip: replaced.ip });
    }

    tokenRefreshFailed(refusal: RefusedRenewal): void {
        this.logger.warn({ event: "WEBSOCKET_TOKEN_REFRESH_FAILED", username: refusal.username, role: refusal.role, reason: refusal.reason });
    }

    rateLimited(clientIp: string): void {
        this.logger.warn({ event: "WEBSOCKET_RATE_LIMITED", ip: clientIp });
    }

    messageIgnored(clientIp: string, reason: IgnoredMessageReason): void {
        this.logger.warn({ event: "WEBSOCKET_MESSAGE_IGNORED", reason, ip: clientIp });
    }

    answerIgnored(answer: IgnoredAnswer): void {
        this.reportIgnored("GAME_ANSWER_IGNORED", answer);
    }

    buzzIgnored(buzz: IgnoredBuzz): void {
        this.reportIgnored("GAME_BUZZ_IGNORED", buzz);
    }

    buzzReceived(buzz: ReceivedBuzz): void {
        this.logger.info({ event: "GAME_BUZZ_RECEIVED", game_id: buzz.game_id, question_index: buzz.question_index, participant_order: buzz.participant_order, time_ms: buzz.time_ms });
    }

    gameInError(failure: GameInErrorReport): void {
        this.logger.error({ event: "GAME_IN_ERROR", game_id: failure.game_id, cause: failure.cause });
    }

    scoresSaved(scores: SavedScores): void {
        this.logger.info({ event: "GAME_QUESTION_SCORES_SAVED", game_id: scores.game_id, question_index: scores.question_index, participants_count: scores.participants_count });
    }

    intermediateRankingRequested(ranking: RequestedIntermediateRanking): void {
        this.logger.info({ event: "GAME_INTERMEDIATE_RANKING_REQUESTED", game_id: ranking.game_id, game_status: ranking.game_status, ranking_size: ranking.ranking_size });
    }

    gameStateSyncSent(sync: SentGameStateSync): void {
        this.logger.info({ event: "GAME_STATE_SYNC_SENT", game_id: sync.game_id, status: sync.status });
    }

    gameResumedSent(resumption: SentGameResumption): void {
        this.logger.info({ event: "GAME_RESUMED_SENT", game_id: resumption.game_id, username: resumption.username });
    }

    systemSoundSent(sound: SentSystemSound): void {
        this.logger.info({ event: "SYSTEM_SOUND_SENT", sound_id: sound.sound_id, trigger: sound.trigger, targets_reached: sound.targets_reached });
    }

    systemSoundNoTargets(sound: SystemSoundTrigger): void {
        this.logger.info({ event: "SYSTEM_SOUND_NO_TARGETS", sound_id: sound.sound_id, trigger: sound.trigger });
    }

    systemSoundSendFailed(failure: FailedSystemSound): void {
        this.logger.warn({ event: "SYSTEM_SOUND_SEND_FAILED", sound_id: failure.sound_id, username: failure.username, error: failure.error });
    }

    systemSoundTargetNotConnected(target: UnreachedSystemSoundTarget): void {
        this.logger.warn({ event: "SYSTEM_SOUND_TARGET_NOT_CONNECTED", sound_id: target.sound_id, username: target.username });
    }

    questionMediaSent(media: SentQuestionMedia): void {
        this.logger.info({ event: "QUESTION_MEDIA_SENT", question_index: media.question_index, media: media.media, targets_reached: media.targets_reached });
    }

    soundPlayed(sound: PlayedSound): void {
        this.logger.info({ event: "SOUND_PLAYED", sound_id: sound.sound_id, targets_requested: sound.targets_requested, targets_reached: sound.targets_reached });
    }

    soundNoTargets(sound: { sound_id: string }): void {
        this.logger.info({ event: "SOUND_NO_TARGETS", sound_id: sound.sound_id });
    }

    soundTargetNotConnected(target: UnreachedSystemSoundTarget): void {
        this.logger.warn({ event: "SOUND_TARGET_NOT_CONNECTED", sound_id: target.sound_id, username: target.username });
    }

    soundSendFailed(failure: FailedSystemSound): void {
        this.logger.warn({ event: "SOUND_SEND_FAILED", sound_id: failure.sound_id, username: failure.username, error: failure.error });
    }

    broadcastSendFailed(failure: FailedBroadcast): void {
        this.logger.warn({ event: "BROADCAST_SEND_FAILED", message_type: failure.message_type, username: failure.username, error: failure.error });
    }

    private reportIgnored(event: string, ignored: IgnoredAnswer | IgnoredBuzz): void {
        this.logger.warn({ event, reason: ignored.reason, participant_order: ignored.participant_order, game_id: ignored.game_id, sub: ignored.sub });
    }

    private reportAuthFailure(reason: string, clientIp: string): void {
        this.logger.warn({ event: "WEBSOCKET_AUTH_FAILED", reason, ip: clientIp });
    }
}
