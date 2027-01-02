import { beforeEach, describe, expect, it, vi } from "vitest";
import pino from 'pino';
import { PinoWsEventReporter } from "./pino-ws-event-reporter";
import { withCorrelationId } from "../common/correlation-context";

describe("Pino websocket event reporter", () => {
    let mockPino: Pick<pino.Logger, 'info' | 'warn' | 'error'>;
    let reporter: PinoWsEventReporter;
    const clientIp = "127.0.0.1" as const;

    beforeEach(() => {
        mockPino = {
            info: vi.fn(),
            warn: vi.fn(),
            error: vi.fn()
        };
        reporter = new PinoWsEventReporter(mockPino);
    });

    it("reports an established connection with its IP", () => {
        reporter.connected(clientIp);
        expect(mockPino.info).toHaveBeenCalledWith({ event: "WEBSOCKET_CONNECTED", ip: clientIp });
    });

    it("reports a connection close because of a token expired", () => {
        reporter.tokenExpired(clientIp);
        expect(mockPino.warn).toHaveBeenCalledWith({ event: "WEBSOCKET_AUTH_FAILED", reason: "Token expired.", ip: clientIp })
    });

    it("reports a connection close because of an invalid token", () => {
        reporter.invalidToken(clientIp);
        expect(mockPino.warn).toHaveBeenCalledWith({ event: "WEBSOCKET_AUTH_FAILED", reason: "Invalid token.", ip: clientIp });
    });

    it("reports a connection close because of an authentication timeout", () => {
        reporter.authenticationTimeout(clientIp);
        expect(mockPino.warn).toHaveBeenCalledWith({ event: "WEBSOCKET_AUTH_FAILED", reason: "Authentication timeout.", ip: clientIp });
    });

    it("reports that the server is full with its IP", () => {
        reporter.serverFull(clientIp);
        expect(mockPino.info).toHaveBeenCalledWith({ event: "WEBSOCKET_SERVER_FULL", ip: clientIp });
    });

    it("reports a connection close because of internal error", () => {
        reporter.internalError(clientIp);
        expect(mockPino.error).toHaveBeenCalledWith({ event: "WEBSOCKET_INTERNAL_ERROR", ip: clientIp });
    });

    it("US-011/CA-36 reports a game put in IN_ERROR as an error, with its identifier and the technical cause of the failed save", () => {
        reporter.gameInError({ game_id: "019d9a00-0000-7000-8000-000000000001", cause: "SQLITE_IOERR: disk I/O error" });
        expect(mockPino.error).toHaveBeenCalledExactlyOnceWith({ event: "GAME_IN_ERROR", game_id: "019d9a00-0000-7000-8000-000000000001", cause: "SQLITE_IOERR: disk I/O error" });
    });

    it("US-015/CA-8 reports a connection closed because it stopped answering pings, as a warning, with its username, role, IP and missed pings", () => {
        reporter.heartbeatTimeout({ username: "quiz_buzzer_01", role: "buzzer", ip: clientIp, missedPings: 3 });
        expect(mockPino.warn).toHaveBeenCalledExactlyOnceWith({ event: "WEBSOCKET_HEARTBEAT_TIMEOUT", username: "quiz_buzzer_01", role: "buzzer", ip: clientIp, missed_pings: 3 });
    });

    it("US-021/CA-2 reports a warning sent to a client before its token expires, as information, with its username, role and the seconds left", () => {
        reporter.tokenExpiringSoon({ username: "quiz_buzzer_01", role: "buzzer", expiresIn: 300 });
        expect(mockPino.info).toHaveBeenCalledExactlyOnceWith({ event: "WEBSOCKET_TOKEN_EXPIRING_SOON", username: "quiz_buzzer_01", role: "buzzer", expires_in: 300 });
    });

    it("US-021/CA-11 reports a token renewed on a connection, as information, with the username and the role of the client", () => {
        reporter.tokenRefreshed({ username: "quiz_buzzer_01", role: "buzzer" });
        expect(mockPino.info).toHaveBeenCalledExactlyOnceWith({ event: "WEBSOCKET_TOKEN_REFRESHED", username: "quiz_buzzer_01", role: "buzzer" });
    });

    it("US-021/CA-7 reports a connection closed because its token expired, as a warning, with the username and the role of the client", () => {
        reporter.connectionExpired({ username: "quiz_buzzer_01", role: "buzzer" });
        expect(mockPino.warn).toHaveBeenCalledExactlyOnceWith({ event: "WEBSOCKET_TOKEN_EXPIRED", username: "quiz_buzzer_01", role: "buzzer" });
    });

    it.each([
        [true, 1],
        [false, 0],
    ])("reports a successful authentication with admin_connected %s as %s", (adminConnected, expected) => {
        reporter.authenticated({ username: "quiz_buzzer_03", role: "buzzer", ip: clientIp, buzzersConnected: 3, adminConnected, buzzersMax: 10 });
        expect(mockPino.info).toHaveBeenCalledWith({
            event: "WEBSOCKET_AUTHENTICATED",
            username: "quiz_buzzer_03",
            role: "buzzer",
            ip: clientIp,
            buzzers_connected: 3,
            buzzers_max: 10,
            admin_connected: expected
        });
    });

    it.each([
        [true, 1],
        [false, 0]
    ])("reports a disconnection with admin_connected %s as %s", (adminConnected, expected) => {
        reporter.disconnected({ username: "quiz_buzzer_03", role: "buzzer", ip: clientIp, closeCode: 1006, buzzersConnected: 3, adminConnected, buzzersMax: 10 });
        expect(mockPino.info).toHaveBeenCalledWith({
            event: "WEBSOCKET_DISCONNECTED",
            username: "quiz_buzzer_03",
            role: "buzzer",
            ip: clientIp,
            close_code: 1006,
            buzzers_connected: 3,
            buzzers_max: 10,
            admin_connected: expected
        });
    });

    it("US-022/CA-38 reports a connection replaced by a newer one, as information, with who it was and the IP of the newer one", () => {
        reporter.sessionReplaced({ username: "quiz_buzzer_03", role: "buzzer", ip: clientIp });
        expect(mockPino.info).toHaveBeenCalledExactlyOnceWith({ event: "WEBSOCKET_SESSION_REPLACED", username: "quiz_buzzer_03", role: "buzzer", ip: clientIp });
    });

    it("US-022/CA-39 reports a refused token renewal, as a warning, with who asked and why, without the token", () => {
        reporter.tokenRefreshFailed({ username: "quiz_buzzer_03", role: "buzzer", reason: "TOKEN_MISMATCH" });
        expect(mockPino.warn).toHaveBeenCalledExactlyOnceWith({ event: "WEBSOCKET_TOKEN_REFRESH_FAILED", username: "quiz_buzzer_03", role: "buzzer", reason: "TOKEN_MISMATCH" });
    });

    it("reports a connection close because of a rate limit", () => {
        reporter.rateLimited(clientIp);
        expect(mockPino.warn).toHaveBeenCalledWith({ event: "WEBSOCKET_RATE_LIMITED", ip: clientIp });
    });

    it.each([
        "invalid_message",
        "unknown_type",
        "not_permitted_for_role"
    ] as const)("reports an ignored message with its reason %s and the IP, without its content", (reason) => {
        reporter.messageIgnored(clientIp, reason);
        expect(mockPino.warn).toHaveBeenCalledWith({ event: "WEBSOCKET_MESSAGE_IGNORED", reason, ip: clientIp });
    });

    it.each([
        ["UNKNOWN_PARTICIPANT", "019d9a00-0000-7000-8000-000000000001", null],
        ["DUPLICATE_ANSWER", "019d9a00-0000-7000-8000-000000000001", 2],
        ["INVALID_STATE", null, null]
    ] as const)("US-011/CA-18 to CA-22 reports an ignored answer with its reason %s, its game, its participant and the subject of the buzzer, as a warning", (reason, gameId, participantOrder) => {
        reporter.answerIgnored({ reason, game_id: gameId, participant_order: participantOrder, sub: "sub-B" });
        expect(mockPino.warn).toHaveBeenCalledExactlyOnceWith({ event: "GAME_ANSWER_IGNORED", reason, participant_order: participantOrder, game_id: gameId, sub: "sub-B" });
    });

    it("US-012/CA-14 reports a buzz received with its game, its question index, its participant and its time, as information", () => {
        reporter.buzzReceived({ game_id: "019d9a00-0000-7000-8000-000000000001", question_index: 2, participant_order: 3, time_ms: 4100 });
        expect(mockPino.info).toHaveBeenCalledExactlyOnceWith({
            event: "GAME_BUZZ_RECEIVED", game_id: "019d9a00-0000-7000-8000-000000000001", question_index: 2, participant_order: 3, time_ms: 4100
        });
    });

    it.each([
        ["UNKNOWN_PARTICIPANT", "019d9a00-0000-7000-8000-000000000001", null],
        ["INVALID_STATE", null, null]
    ] as const)("US-012/CA-17 and CA-18 reports an ignored buzz with its reason %s, its game, its participant and the subject of the buzzer, as a warning", (reason, gameId, participantOrder) => {
        reporter.buzzIgnored({ reason, game_id: gameId, participant_order: participantOrder, sub: "sub-B" });
        expect(mockPino.warn).toHaveBeenCalledExactlyOnceWith({ event: "GAME_BUZZ_IGNORED", reason, participant_order: participantOrder, game_id: gameId, sub: "sub-B" });
    });

    it("US-011/CA-24 and CA-33 reports the scores saved for a question with its game, its index and the number of participants, as information", () => {
        reporter.scoresSaved({ game_id: "019d9a00-0000-7000-8000-000000000001", question_index: 0, participants_count: 3 });
        expect(mockPino.info).toHaveBeenCalledExactlyOnceWith({
            event: "GAME_QUESTION_SCORES_SAVED", game_id: "019d9a00-0000-7000-8000-000000000001", question_index: 0, participants_count: 3
        });
    });

    it("US-014/CA-16 reports the intermediate ranking requested with its game, its status and its size, as information", () => {
        reporter.intermediateRankingRequested({ game_id: "019d9a00-0000-7000-8000-000000000001", game_status: "QUESTION_CLOSED", ranking_size: 3 });
        expect(mockPino.info).toHaveBeenCalledExactlyOnceWith({
            event: "GAME_INTERMEDIATE_RANKING_REQUESTED", game_id: "019d9a00-0000-7000-8000-000000000001", game_status: "QUESTION_CLOSED", ranking_size: 3
        });
    });

    it("US-019/CA-24 reports a game state sync sent with its game and its status, as information", () => {
        reporter.gameStateSyncSent({ game_id: "019d9a00-0000-7000-8000-000000000001", status: "OPEN" });
        expect(mockPino.info).toHaveBeenCalledExactlyOnceWith({ event: "GAME_STATE_SYNC_SENT", game_id: "019d9a00-0000-7000-8000-000000000001", status: "OPEN" });
    });

    it("US-019/CA-25 reports a game resumption sent with its game and the username of the buzzer, as information", () => {
        reporter.gameResumedSent({ game_id: "019d9a00-0000-7000-8000-000000000001", username: "quiz_buzzer_01" });
        expect(mockPino.info).toHaveBeenCalledExactlyOnceWith({ event: "GAME_RESUMED_SENT", game_id: "019d9a00-0000-7000-8000-000000000001", username: "quiz_buzzer_01" });
    });

    it("US-018/CA-9 reports a system sound sent with its identifier, its trigger and the number of buzzers reached, as information", () => {
        reporter.systemSoundSent({ sound_id: "BUZZ_LOCKED", trigger: "auto", targets_reached: 3 });
        expect(mockPino.info).toHaveBeenCalledExactlyOnceWith({ event: "SYSTEM_SOUND_SENT", sound_id: "BUZZ_LOCKED", trigger: "auto", targets_reached: 3 });
    });

    it("US-018/CA-9 reports a system sound without any buzzer to receive it with its identifier and its trigger, as information", () => {
        reporter.systemSoundNoTargets({ sound_id: "GAME_END", trigger: "auto" });
        expect(mockPino.info).toHaveBeenCalledExactlyOnceWith({ event: "SYSTEM_SOUND_NO_TARGETS", sound_id: "GAME_END", trigger: "auto" });
    });

    it("US-018/CA-9 reports a system sound that a buzzer could not be sent with its identifier, the buzzer and the error, as a warning", () => {
        reporter.systemSoundSendFailed({ sound_id: "TIMER_END", username: "quiz_buzzer_02", error: "socket broken" });
        expect(mockPino.warn).toHaveBeenCalledExactlyOnceWith({ event: "SYSTEM_SOUND_SEND_FAILED", sound_id: "TIMER_END", username: "quiz_buzzer_02", error: "socket broken" });
    });

    it("US-018/CA-14 reports a buzzer named for a system sound that is not connected with the sound and the username, as a warning", () => {
        reporter.systemSoundTargetNotConnected({ sound_id: "WAITING", username: "quiz_buzzer_09" });
        expect(mockPino.warn).toHaveBeenCalledExactlyOnceWith({ event: "SYSTEM_SOUND_TARGET_NOT_CONNECTED", sound_id: "WAITING", username: "quiz_buzzer_09" });
    });

    it("US-018/CA-10 reports a system sound that the master asked for with the trigger manual", () => {
        reporter.systemSoundSent({ sound_id: "SUSPENSE", trigger: "manual", targets_reached: 2 });
        expect(mockPino.info).toHaveBeenCalledExactlyOnceWith({ event: "SYSTEM_SOUND_SENT", sound_id: "SUSPENSE", trigger: "manual", targets_reached: 2 });
    });

    it.each([[0, 2], [3, 0]])("US-017/CA-30 reports a jingle played with its identifier, the usernames asked for (%i) and the buzzers reached (%i), as information", (targetsRequested, targetsReached) => {
        reporter.soundPlayed({ sound_id: "019d9a00-0000-7000-8000-000000000001", targets_requested: targetsRequested, targets_reached: targetsReached });
        expect(mockPino.info).toHaveBeenCalledExactlyOnceWith({ event: "SOUND_PLAYED", sound_id: "019d9a00-0000-7000-8000-000000000001", targets_requested: targetsRequested, targets_reached: targetsReached });
    });

    it("US-017/CA-30 reports a jingle without any buzzer to receive it with its identifier, as information", () => {
        reporter.soundNoTargets({ sound_id: "019d9a00-0000-7000-8000-000000000002" });
        expect(mockPino.info).toHaveBeenCalledExactlyOnceWith({ event: "SOUND_NO_TARGETS", sound_id: "019d9a00-0000-7000-8000-000000000002" });
    });

    it("US-017/CA-24 reports a username asked for a jingle that is no buzzer connected with the jingle and the username, as a warning", () => {
        reporter.soundTargetNotConnected({ sound_id: "019d9a00-0000-7000-8000-000000000003", username: "quiz_buzzer_07" });
        expect(mockPino.warn).toHaveBeenCalledExactlyOnceWith({ event: "SOUND_TARGET_NOT_CONNECTED", sound_id: "019d9a00-0000-7000-8000-000000000003", username: "quiz_buzzer_07" });
    });

    it("US-017/CA-30 reports a jingle that a buzzer could not be sent with the jingle, the buzzer and the error, as a warning", () => {
        reporter.soundSendFailed({ sound_id: "019d9a00-0000-7000-8000-000000000004", username: "quiz_buzzer_05", error: "socket closed" });
        expect(mockPino.warn).toHaveBeenCalledExactlyOnceWith({ event: "SOUND_SEND_FAILED", sound_id: "019d9a00-0000-7000-8000-000000000004", username: "quiz_buzzer_05", error: "socket closed" });
    });

    it("decision #248 reports a message of a broadcast that a recipient could not be sent with the type of the message, the recipient and the error, as a warning", () => {
        reporter.broadcastSendFailed({ message_type: "timer_end", username: "quiz_buzzer_05", error: "socket closed" });
        expect(mockPino.warn).toHaveBeenCalledExactlyOnceWith({ event: "BROADCAST_SEND_FAILED", message_type: "timer_end", username: "quiz_buzzer_05", error: "socket closed" });
    });

    it.each([["image", 2], ["sound", 0]] as const)("US-016/CA-52 reports the %s of a question sent with its index and the number of buzzers reached (%i), as information", (media, targetsReached) => {
        reporter.questionMediaSent({ question_index: 3, media, targets_reached: targetsReached });
        expect(mockPino.info).toHaveBeenCalledExactlyOnceWith({ event: "QUESTION_MEDIA_SENT", question_index: 3, media, targets_reached: targetsReached });
    });

    describe("the correlation id of the message being treated (US-022 CA-24)", () => {
        it.each([
            ["info", () => reporter.tokenRefreshed({ username: "alice", role: "PLAYER" }), { event: "WEBSOCKET_TOKEN_REFRESHED", username: "alice", role: "PLAYER" }],
            ["warn", () => reporter.tokenExpired(clientIp), { event: "WEBSOCKET_AUTH_FAILED", reason: "Token expired.", ip: clientIp }],
            ["error", () => reporter.internalError(clientIp), { event: "WEBSOCKET_INTERNAL_ERROR", ip: clientIp }]
        ] as const)("adds it to a line of level %s written while the message is treated", (level, report, line) => {
            withCorrelationId("message-1", report);
            expect(mockPino[level]).toHaveBeenCalledWith({ ...line, correlation_id: "message-1" });
        });
        it("adds nothing to a line written outside a message (CA-10)", () => {
            reporter.connected(clientIp);
            expect(vi.mocked(mockPino.info).mock.calls[0]?.[0]).not.toHaveProperty("correlation_id");
        });
    });
});
