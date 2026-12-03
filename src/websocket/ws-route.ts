import { FastifyInstance } from "fastify";
import '@fastify/websocket';
import { WsRouteConfiguration } from "./ws-route-configuration.interface";
import { toRoleLabel } from "../users/role-label";
import { RawData, WebSocket } from "ws";
import { rawDataToString } from "./raw-data-to-string";
import { UserRole } from "../users/user-role";
import { Participant } from "../authentication/participant.interface";
import { classifyIncomingMessage } from "./incoming-message";
import { ANSWERS_PENDING, INVALID_STATE, NO_MORE_QUESTIONS } from "../common/error-codes";
import { ClosedSpeedQuestion, CorrectedQuestion, OpenQuestion } from "../games/game-pilot.interface";
import { CancelHandle } from "../common/scheduler.interface";
import { ConnectionSession } from "./connection-session";

const WS_CLOSE_INTERNAL_ERROR = { code: 1011, reason: "Internal server error." } as const;
const WS_CLOSE_INVALID_TOKEN = { code: 4001, reason: "Invalid token." } as const;
const WS_CLOSE_TOKEN_EXPIRED = { code: 4002, reason: "Token expired." } as const;
const WS_CLOSE_AUTH_TIMEOUT = { code: 4003, reason: "Authentication timeout." } as const;
const WS_CLOSE_SESSION_REPLACED = { code: 4004, reason: "Session replaced." } as const;
const WS_CLOSE_SERVER_FULL = { code: 4005, reason: "Server is full." } as const;
const WS_CLOSE_RATE_LIMITED = { code: 4006, reason: "Rate limit exceeded." } as const;

const WS_ERROR_INVALID_STATE = { type: "error", code: INVALID_STATE, message: "This action is not allowed in the current game state." } as const;
const WS_ERROR_NO_MORE_QUESTIONS = { type: "error", code: NO_MORE_QUESTIONS, message: "There is no more question to play." } as const;
const WS_ERROR_ANSWERS_PENDING = { type: "error", code: ANSWERS_PENDING, message: "Some players have not answered yet." } as const;

const AUTH_TIMEOUT_WS = 60_000;

// The token of an authentication message; undefined when the message is not JSON, is not of type "auth" or carries no token.
function readAuthToken(data: RawData): string | undefined {
    let message: { type?: string, token?: string };
    try {
        message = JSON.parse(rawDataToString(data)) as { type?: string, token?: string };
    } catch {
        return undefined;
    }
    if (message.type !== "auth") {
        return undefined;
    }
    return message.token;
}

export default function wsRoute(app: FastifyInstance, config: WsRouteConfiguration) {
    const { registry } = config;
    // The timer of the question open now belongs to the game, not to the connection that revealed the choices: any admin connection may close the question.
    // Each timer is started for a question, which the pilot is given when it ends: a timer that outlives its question (a game deleted meanwhile) acts on nothing.
    let questionTimer: CancelHandle | undefined;
    app.get('/ws', { websocket: true }, (socket, request) => {
        if (!config.wsConnectionPolicy.admit(request.ip, config.clock.now())) {
            config.wsEventReporter.rateLimited(request.ip);
            socket.close(WS_CLOSE_RATE_LIMITED.code, WS_CLOSE_RATE_LIMITED.reason);
            return;
        }
        const session = new ConnectionSession();
        config.wsEventReporter.connected(request.ip);
        const schedulerCallback = () => {
            config.wsEventReporter.authenticationTimeout(request.ip);
            socket.close(WS_CLOSE_AUTH_TIMEOUT.code, WS_CLOSE_AUTH_TIMEOUT.reason);
        };
        const handle = config.scheduler.schedule(schedulerCallback, AUTH_TIMEOUT_WS);
        const answerGameStateRequest = () => {
            const connectedBuzzers = registry.players().map(player => player.username);
            socket.send(JSON.stringify({ type: "game_state_sync", connected_buzzers: connectedBuzzers }));
        };
        // A broadcast goes to every buzzer connected, but the ones whose subjects are given, and to the admin given, which is none when no admin is connected.
        const sendToBuzzersAnd = (admin: WebSocket | undefined, message: object, exceptSubs?: string[]) => {
            const text = JSON.stringify(message);
            registry.players().filter(player => !exceptSubs?.includes(player.sub)).forEach(player => player.ws.send(text));
            admin?.send(text);
        };
        // The buzzer with that subject is sent the message when it is connected; nothing is sent, and nothing is replayed later, when it is not or when no buzzer is assigned.
        const sendToBuzzerOf = (sub: string | null, message: object) => {
            if (sub !== null) {
                registry.get(sub)?.ws.send(JSON.stringify(message));
            }
        };
        // The question is closed to the answers before anyone is told, in the same turn of the event loop as the answers it races with. Nobody is told when the
        // timer is not the one of the question open now.
        const announceTimerEnd = (open: OpenQuestion) => {
            if (config.gamePilot.expireQuestion(open)) {
                sendToBuzzersAnd(registry.admin()?.ws, { type: "timer_end" });
            }
        };
        // The SPEED question nobody buzzed on is closed, then every buzzer and the admin then connected are told that its timer is over. The timer has no message to
        // answer and no connection to close: what the pilot throws is reported, and nothing is sent (the game stays QUESTION_OPEN).
        const closeSpeedQuestion = (open: OpenQuestion) => {
            try {
                const closing = config.gamePilot.closeExpiredSpeedQuestion(open);
                if (closing.kind === "closed") {
                    const admin = registry.admin()?.ws;
                    sendToBuzzersAnd(admin, { type: "timer_end" });
                    sendSpeedResults(closing.question, admin);
                }
            } catch {
                config.wsEventReporter.internalError(request.ip);
            }
        };
        const refuseControl = () => {
            socket.send(JSON.stringify(WS_ERROR_INVALID_STATE));
        };
        // The title goes to every buzzer and to the admin, whose message it answers.
        const announceTitle = () => {
            const announcement = config.gamePilot.announceTitle();
            if (announcement.kind === "announced") {
                sendToBuzzersAnd(socket, { type: "question_title", ...announcement.question });
            } else if (announcement.kind === "opened") {
                sendToBuzzersAnd(socket, { type: "question_open", ...announcement.question });
                questionTimer = config.scheduler.schedule(() => closeSpeedQuestion(announcement.open), announcement.question.time_limit * 1000);
            } else if (announcement.kind === "no_more_questions") {
                socket.send(JSON.stringify(WS_ERROR_NO_MORE_QUESTIONS));
            } else {
                refuseControl();
            }
        };
        // The choices go to every buzzer and to the admin, whose message they answer; the timer of the question starts, and its end goes to every buzzer and to the admin then connected.
        const revealChoices = () => {
            const revelation = config.gamePilot.revealChoices();
            if (revelation.kind === "revealed") {
                sendToBuzzersAnd(socket, { type: "question_choices", ...revelation.question });
                questionTimer = config.scheduler.schedule(() => announceTimerEnd(revelation.open), revelation.question.time_limit * 1000);
            } else {
                refuseControl();
            }
        };
        // The question is closed: its timer is cancelled and the scores saved are reported. Each buzzer connected of a participant is sent the result of that
        // participant, and the admin whose message it answers the result of everyone; a participant whose buzzer is not connected is sent nothing, and nothing is replayed
        // to it later. The admin is refused when the question is not open, or when answers are pending and its timer is running.
        const correctQuestion = () => {
            const correction = config.gamePilot.correctQuestion();
            if (correction.kind === "corrected") {
                questionTimer?.cancel();
                config.wsEventReporter.scoresSaved({
                    game_id: correction.game_id, question_index: correction.question_index, participants_count: correction.participants_count
                });
                sendResults(correction);
            } else if (correction.kind === "answers_pending") {
                socket.send(JSON.stringify(WS_ERROR_ANSWERS_PENDING));
            } else {
                refuseControl();
            }
        };
        // The next question opens without any message. After the last question the game is completed, and every buzzer connected, whether or not it has a participant,
        // and the admin whose message it answers are sent the final ranking; the admin is refused when the question is not closed.
        const moveToNextQuestion = () => {
            const move = config.gamePilot.moveToNextQuestion();
            if (move.kind === "completed") {
                sendToBuzzersAnd(socket, { type: "game_completed", ranking: move.ranking });
            } else if (move.kind === "invalid_state") {
                refuseControl();
            }
        };
        // The SPEED question is closed: each buzzer connected of a participant is sent the result of that participant, with the correct answer as the question stores it
        // and no answer of the player, and the admin given is sent the summary, which has no correct answer; nothing is replayed to a buzzer that is not connected.
        const sendSpeedResults = (question: ClosedSpeedQuestion, admin: WebSocket | undefined) => {
            question.results.forEach(result => sendToBuzzerOf(result.buzzer_sub, {
                type: "question_result", correct_answer: question.correct_answer, correct: result.correct, points_earned: result.points_earned, cumulative_score: result.cumulative_score
            }));
            const { winner } = question;
            admin?.send(JSON.stringify({
                type: "question_result_summary",
                winner: winner === null ? null : {
                    participant_order: winner.participant_order, participant_name: winner.participant_name, time_ms: winner.time_ms, points_earned: winner.points_earned,
                    cumulative_score: winner.cumulative_score
                },
                buzzers: question.buzzers, ranking: question.ranking
            }));
        };
        // The answer of the buzzer that holds the question is validated: the scores saved are reported and the results go out. The admin is refused when no buzzer holds the question.
        const validateAnswer = () => {
            const validation = config.gamePilot.validateAnswer();
            if (validation.kind === "validated") {
                config.wsEventReporter.scoresSaved({ game_id: validation.question.game_id, question_index: validation.question.question_index, participants_count: 1 });
                sendSpeedResults(validation.question, socket);
            } else {
                refuseControl();
            }
        };
        // The answer of the buzzer that holds the question is invalidated: that buzzer is told, then either the question closes and the results go out, with no
        // buzz_unlocked, or it is put back in play: its timer runs again with the time left and every buzzer not invalidated, and the admin, are told they may buzz.
        const invalidateAnswer = () => {
            const invalidation = config.gamePilot.invalidateAnswer();
            if (invalidation.kind === "invalid_state") {
                refuseControl();
                return;
            }
            registry.get(invalidation.invalidated_sub)?.ws.send(JSON.stringify({ type: "buzz_invalidated" }));
            if (invalidation.kind === "closed") {
                sendSpeedResults(invalidation.question, socket);
                return;
            }
            questionTimer = config.scheduler.schedule(() => closeSpeedQuestion(invalidation.open), invalidation.remaining_ms);
            sendToBuzzersAnd(socket, { type: "buzz_unlocked", remaining_seconds: Math.ceil(invalidation.remaining_ms / 1000) }, invalidation.invalidated_subs);
        };
        const sendResults = (correction: CorrectedQuestion) => {
            correction.results.forEach(result => sendToBuzzerOf(result.buzzer_sub, {
                type: "question_result", correct_answer: correction.correct_answer, player_answer: result.answer, correct: result.correct,
                points_earned: result.points_earned, cumulative_score: result.cumulative_score
            }));
            socket.send(JSON.stringify({
                type: "question_result_summary", correct_answer: correction.correct_answer,
                results: correction.results.map(result => ({
                    participant_order: result.participant_order, participant_name: result.participant_name, answer: result.answer, time_ms: result.time_ms,
                    correct: result.correct, points_earned: result.points_earned, cumulative_score: result.cumulative_score
                })),
                ranking: correction.ranking
            }));
        };
        // A buzzer is registered, so its subject is known, before any message of its role is accepted.
        const buzzerSubject = () => session.subject as string;
        // The buzzer is told that its buzz locked the question, and every other buzzer and the admin, if one is connected, whose buzz it is.
        const recordBuzz = () => {
            const sub = buzzerSubject();
            const buzz = config.gamePilot.buzz(sub);
            if (buzz.kind === "locked") {
                questionTimer?.cancel();
                config.wsEventReporter.buzzReceived({
                    game_id: buzz.game_id, question_index: buzz.question_index, participant_order: buzz.participant_order, time_ms: buzz.time_ms
                });
                socket.send(JSON.stringify({ type: "buzz_accepted" }));
                sendToBuzzersAnd(registry.admin()?.ws, {
                    type: "buzz_locked", buzzer_username: session.username, participant_order: buzz.participant_order, participant_name: buzz.participant_name
                }, [sub]);
            } else {
                config.wsEventReporter.buzzIgnored({ reason: buzz.reason, game_id: buzz.game_id, participant_order: buzz.participant_order, sub });
            }
        };
        // The admin is told once per question that every player required has answered; the pilot says when. Without an admin the pilot is not asked,
        // so that the admin who authenticates next is the one told.
        const announceAllAnswered = () => {
            const admin = registry.admin();
            if (admin !== undefined && config.gamePilot.announceAllAnswered()) {
                admin.ws.send(JSON.stringify({ type: "all_answered" }));
            }
        };
        // The buzzer is told that its answer was taken, and the admin, if one is connected, who answered what; an answer ignored is only reported.
        const recordAnswer = (value: unknown) => {
            const sub = buzzerSubject();
            const recording = config.gamePilot.recordAnswer(sub, value);
            if (recording.kind === "ignored") {
                config.wsEventReporter.answerIgnored({ reason: recording.reason, game_id: recording.game_id, participant_order: recording.participant_order, sub });
                return;
            }
            socket.send(JSON.stringify({ type: "answer_received" }));
            registry.admin()?.ws.send(JSON.stringify({
                type: "player_answered",
                participant_order: recording.participant_order,
                participant_name: recording.participant_name,
                answer: recording.answer,
                time_ms: recording.time_ms
            }));
            announceAllAnswered();
        };
        // A well-formed message of the right role without a treatment here is accepted without effect: each treatment is plugged here by the slice that brings it.
        const treatments = new Map<string, (value: unknown) => void>([
            ["trigger_title", announceTitle],
            ["trigger_choices", revealChoices],
            ["trigger_correction", correctQuestion],
            ["trigger_next_question", moveToNextQuestion],
            ["validate_answer", validateAnswer],
            ["invalidate_answer", invalidateAnswer],
            ["answer", recordAnswer],
            ["buzz", recordBuzz]
        ]);
        const routeMessage = (data: RawData) => {
            const verdict = classifyIncomingMessage(rawDataToString(data), session.role);
            if (verdict.kind === "ignored") {
                config.wsEventReporter.messageIgnored(request.ip, verdict.reason);
            } else if (verdict.kind === "request_game_state") {
                answerGameStateRequest();
            } else {
                treatments.get(verdict.type)?.(verdict.value);
            }
        };
        const rejectInvalidToken = () => {
            config.wsEventReporter.invalidToken(request.ip);
            socket.close(WS_CLOSE_INVALID_TOKEN.code, WS_CLOSE_INVALID_TOKEN.reason);
        };
        // Returns false, registry untouched by the newcomer, when the server is full.
        const register = (sub: string, participant: Participant): boolean => {
            if (participant.role === UserRole.ADMIN) {
                const oldAdmin = registry.removeAdmin();
                oldAdmin?.ws.close(WS_CLOSE_SESSION_REPLACED.code, WS_CLOSE_SESSION_REPLACED.reason);
            }
            const existing = registry.get(sub);
            if (existing === undefined && participant.role !== UserRole.ADMIN && registry.players().length >= config.maxConnections) {
                return false;
            }
            if (existing !== undefined) {
                existing.ws.close(WS_CLOSE_SESSION_REPLACED.code, WS_CLOSE_SESSION_REPLACED.reason);
            }
            session.username = participant.username;
            session.role = participant.role;
            registry.register(sub, socket, participant);
            return true;
        };
        const announce = (participant: Participant, token: string) => {
            const expiration = config.expirationExtractor.extract(token);
            const now = config.clock.now().getTime() / 1000;
            const expiresIn = Math.floor(expiration - now);
            socket.send(JSON.stringify({
                type: "auth_success",
                username: participant.username,
                role: toRoleLabel(participant.role),
                expires_in: expiresIn
            }));
            const admin = registry.admin();
            const buzzersConnected = registry.players().length;
            const adminConnected = admin !== undefined;
            admin?.ws.send(JSON.stringify({ type: "buzzer_connected", username: participant.username }));
            config.wsEventReporter.authenticated({ buzzersConnected, adminConnected, buzzersMax: config.maxConnections });
        };
        const authenticate = async (data: RawData) => {
            const token = readAuthToken(data);
            if (token === undefined) {
                rejectInvalidToken();
                return;
            }
            const inspection = config.tokenValidator.inspectToken(token);
            if (inspection.reason === "expired") {
                config.wsEventReporter.tokenExpired(request.ip);
                socket.close(WS_CLOSE_TOKEN_EXPIRED.code, WS_CLOSE_TOKEN_EXPIRED.reason);
                return;
            }
            if (!inspection.valid) {
                rejectInvalidToken();
                return;
            }
            session.subject = config.subjectExtractor.extract(token);
            const participant = await config.participantResolver.resolve(session.subject);
            if (participant === null) {
                rejectInvalidToken();
                return;
            }
            if (!register(session.subject, participant)) {
                config.wsEventReporter.serverFull(request.ip);
                socket.close(WS_CLOSE_SERVER_FULL.code, WS_CLOSE_SERVER_FULL.reason);
                return;
            }
            announce(participant, token);
            announceAllAnswered();
        };
        const handleMessage = async (data: RawData) => {
            try {
                if (session.authenticated) {
                    routeMessage(data);
                    return;
                }
                session.authenticated = true;
                handle.cancel();
                await authenticate(data);
            } catch {
                config.wsEventReporter.internalError(request.ip);
                socket.close(WS_CLOSE_INTERNAL_ERROR.code, WS_CLOSE_INTERNAL_ERROR.reason);
            }
        };
        socket.on('message', (data) => { void handleMessage(data); });
        socket.on('close', () => {
            if (session.subject !== undefined) {
                const leaving = registry.get(session.subject);
                if (leaving?.ws !== socket) {
                    return;
                }
                registry.delete(session.subject);
                // The admin left in the registry is told that a buzzer left; when the admin itself leaves, there is no other one (a second admin replaces the first).
                const admin = registry.admin();
                admin?.ws.send(JSON.stringify({ type: "buzzer_disconnected", username: session.username }));
                const buzzersConnected = registry.players().length;
                config.wsEventReporter.disconnected({ buzzersConnected, adminConnected: admin !== undefined, buzzersMax: config.maxConnections });
                // The handler of an event has no caller to catch what the pilot throws: the failure is reported, the connections stay up.
                try {
                    announceAllAnswered();
                } catch {
                    config.wsEventReporter.internalError(request.ip);
                }
            }
        });
    });
}
