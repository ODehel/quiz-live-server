import { FastifyInstance } from "fastify";
import '@fastify/websocket';
import { WsRouteConfiguration } from "./ws-route-configuration.interface";
import { RawData } from "ws";
import { rawDataToString } from "./raw-data-to-string";
import { AcceptedFields, classifyIncomingMessage } from "./incoming-message";
import { ANSWERS_PENDING, INTERNAL_ERROR, INVALID_MESSAGE, INVALID_STATE, MEDIA_NOT_FOUND, NO_MORE_QUESTIONS, SOUND_NOT_FOUND, UNKNOWN_SYSTEM_SOUND } from "../common/error-codes";
import { BuzzerSub } from "../games/buzzer-sub";
import { ClosedSpeedQuestion, CorrectedQuestion, GameState, OpenQuestion, SpeedAnswerInvalidation } from "../games/game-pilot.interface";
import { mcqQuestionResultOf, speedQuestionResultOf } from "../games/question-result";
import { CancelHandle } from "../common/scheduler.interface";
import { ConnectionSession } from "./connection-session";
import { BuzzerIdentity, SessionIdentity } from "./session-identity";
import { UserRole } from "../users/user-role";
import { parseSoundRequest, SystemSounds } from "./system-sounds";
import { JinglePlayer } from "./jingle-player";
import { closeMissedBuzzer, Recipient, sendTo } from "./buzzer-delivery";
import { readSoundFields } from "./sound-request";
import { WS_CLOSE_INTERNAL_ERROR } from "./ws-close-codes";
import { questionMediaOf } from "./question-media";
import { TimeLimit } from "../games/time-limit";
import { GameInErrorError } from "../games/game-in-error-error";
import { withCorrelationId } from "../common/correlation-context";

const WS_CLOSE_RATE_LIMITED = { code: 4006, reason: "Rate limit exceeded." } as const;

const WS_ERROR_INVALID_STATE = { type: "error", code: INVALID_STATE, message: "This action is not allowed in the current game state." } as const;
const WS_ERROR_NO_MORE_QUESTIONS = { type: "error", code: NO_MORE_QUESTIONS, message: "There is no more question to play." } as const;
const WS_ERROR_ANSWERS_PENDING = { type: "error", code: ANSWERS_PENDING, message: "Some players have not answered yet." } as const;

const WS_ERROR_INTERNAL_ERROR = { type: "error", code: INTERNAL_ERROR, message: "The game is in error: its state could not be saved." } as const;

const WS_ERROR_INVALID_SOUND_ID = { type: "error", code: INVALID_MESSAGE, message: "Missing or invalid field: sound_id." } as const;
const WS_ERROR_INVALID_TARGETS = { type: "error", code: INVALID_MESSAGE, message: "Missing or invalid field: targets." } as const;
const WS_ERROR_MEDIA_NOT_FOUND = { type: "error", code: MEDIA_NOT_FOUND, message: "The question has no media of this type." } as const;
const WS_ERROR_INVALID_TOKEN = { type: "error", code: INVALID_MESSAGE, message: "Missing or invalid field: token." } as const;
const WS_ERROR_INVALID_MEDIA = { type: "error", code: INVALID_MESSAGE, message: "Missing or invalid field: media." } as const;
const WS_ERROR_SOUND_NOT_FOUND = { type: "error", code: SOUND_NOT_FOUND, message: "The requested sound was not found." } as const;
const WS_ERROR_UNKNOWN_SYSTEM_SOUND = { type: "error", code: UNKNOWN_SYSTEM_SOUND, message: "Unknown system sound identifier." } as const;

// How often the clients are told the time left on the timer of the open question (US-011 CA-11, US-012 CA-9).
const TICK_INTERVAL_MS = 5_000;

// How long a buzzer that left keeps the SPEED question it holds (US-012 CA-26a, decision #283).
const HOLDER_GRACE_MS = 5_000;

// A treatment of a message of the admin: the fields of the message, and the admin that sent it, as a recipient of a broadcast.
type AdminTreatment = (message: AcceptedFields, admin: Recipient) => void | Promise<void>;

export default function wsRoute(app: FastifyInstance, config: WsRouteConfiguration) {
    const { registry } = config;
    // The sound of an event is sent after the message of the event, so that each buzzer is told what happens before it hears it.
    const systemSounds = new SystemSounds(registry, config.wsEventReporter);
    const jinglePlayer = new JinglePlayer(registry, config.wsEventReporter);
    // The timer of the question open now belongs to the game, not to the connection that revealed the choices: any admin connection may close the question.
    // Each timer is started for a question, which the pilot is given when it ends: a timer that outlives its question (a game deleted meanwhile) acts on nothing.
    let questionTimer: CancelHandle | undefined;
    // The latest delay of grace of each buzzer that left, which may be the one that holds the SPEED question: it is theirs to come back, until the delay is over or the admin
    // decides. A delay over or cancelled stays here until the buzzer's next one replaces it: cancelling it again does nothing.
    const holderGraces = new Map<BuzzerSub, CancelHandle>();
    app.get('/ws', { websocket: true }, (socket, request) => {
        if (!config.wsConnectionPolicy.admit(request.ip, config.clock.now())) {
            config.wsEventReporter.rateLimited(request.ip);
            socket.close(WS_CLOSE_RATE_LIMITED.code, WS_CLOSE_RATE_LIMITED.reason);
            return;
        }
        const sendGameState = (state: GameState | undefined) => {
            const connectedBuzzers = registry.players().map(player => player.username);
            socket.send(JSON.stringify({ type: "game_state_sync", ...state, connected_buzzers: connectedBuzzers }));
            if (state !== undefined) {
                config.wsEventReporter.gameStateSyncSent({ game_id: state.game_id, status: state.status });
            }
        };
        const answerGameStateRequest = async () => {
            sendGameState(await (session.identity?.role === UserRole.ADMIN ? config.gamePilot.adminGameState() : config.gamePilot.gameState()));
        };
        const sendFailureReports = (message: { type: string }) => ({
            sendFailed: (username: string, error: string) => config.wsEventReporter.broadcastSendFailed({ message_type: message.type, username, error })
        });
        const NOT_REPLAYED_TYPES = ["timer_tick"];
        // A message to a buzzer: one whose socket throws is reported (decision #248) and its socket is closed, so that it reconnects and is replayed what it missed
        // (decision #294, US-019 CA-49). A timer_tick is not worth that: the next one comes, and it is not replayed.
        const sendToBuzzer = (buzzer: Recipient, text: string, message: { type: string }): boolean => {
            const sent = sendTo(buzzer, text, sendFailureReports(message));
            if (!sent && !NOT_REPLAYED_TYPES.includes(message.type)) {
                closeMissedBuzzer(buzzer);
            }
            return sent;
        };
        // A broadcast goes to every buzzer connected, but the ones whose subjects are given, and to the admin given, which is none when no admin is connected.
        // Each recipient is sent the message on its own: one whose socket throws is reported (decision #248) and the others are sent it all the same.
        // Returns the number of buzzers it was sent to; the admin is not counted.
        const sendToBuzzersAnd = <Message extends { type: string }>(admin: Recipient | undefined, message: Message, exceptSubs?: BuzzerSub[]): number => {
            const text = JSON.stringify(message);
            const reached = registry.players().filter(player => !exceptSubs?.includes(player.sub)).filter(player => sendToBuzzer(player, text, message));
            if (admin !== undefined) {
                sendTo(admin, text, sendFailureReports(message));
            }
            return reached.length;
        };
        // A message to a single recipient: a socket that throws is reported (decision #248) and nothing is thrown, whoever the recipient is.
        const sendToOne = <Message extends { type: string }>(recipient: Recipient, message: Message) => {
            sendTo(recipient, JSON.stringify(message), sendFailureReports(message));
        };
        // A write of the pilot failed every attempt and the game is in IN_ERROR (US-011 CA-36): the timer of the question is cancelled, the failure is reported with its
        // technical cause, and the admin connected is told, alone, whoever sent the message that failed. Nothing is closed. False when that is not what failed.
        const tellGameInError = (failure: unknown): boolean => {
            if (!(failure instanceof GameInErrorError)) {
                return false;
            }
            questionTimer?.cancel();
            config.wsEventReporter.gameInError({ game_id: failure.gameId, cause: failure.cause instanceof Error ? failure.cause.message : String(failure.cause) });
            const admin = registry.admin();
            if (admin !== undefined) {
                sendTo(admin, JSON.stringify(WS_ERROR_INTERNAL_ERROR), { sendFailed: (username, error) => config.wsEventReporter.broadcastSendFailed({ message_type: "error", username, error }) });
            }
            return true;
        };
        // What a timer, which has no message to answer and no connection to close, does with what the pilot throws: the admin is told when the game is in error, else the failure is reported.
        const reportTimerFailure = (failure: unknown) => {
            if (!tellGameInError(failure)) {
                config.wsEventReporter.internalError(request.ip);
            }
        };
        // The buzzer with that subject is sent the message when it is connected; nothing is sent, and nothing is replayed later, when it is not or when no buzzer is assigned.
        const sendToBuzzerOf = <Message extends { type: string }>(sub: BuzzerSub | null, message: Message) => {
            const buzzer = sub === null ? undefined : registry.buzzer(sub);
            if (buzzer !== undefined) {
                sendToBuzzer(buzzer, JSON.stringify(message), message);
            }
        };
        // The buzzer of a participant is sent the result of that participant, then the sound of the result: the right answer or the wrong one.
        const sendResultTo = <Result extends { type: string }>(sub: BuzzerSub | null, correct: boolean, result: Result) => {
            sendToBuzzerOf(sub, result);
            systemSounds.toBuzzer(sub, correct ? "CORRECT_ANSWER" : "WRONG_ANSWER");
        };
        // The question is closed to the answers before anyone is told, in the same turn of the event loop as the answers it races with. Nobody is told when the
        // timer is not the one of the question open now. What the pilot or a send throws is reported, and nothing more is sent: the timer has no message to answer
        // and no connection to close.
        const announceTimerEnd = (open: OpenQuestion) => {
            try {
                if (config.gamePilot.expireQuestion(open)) {
                    sendToBuzzersAnd(registry.admin(), { type: "timer_end" });
                    systemSounds.toBuzzers("TIMER_END");
                }
            } catch (failure) {
                reportTimerFailure(failure);
            }
        };
        // The seconds left on the timer of the question go to every buzzer and to the admin connected every five seconds, so that a client corrects its own count. The ticks
        // stop at the first one for which the pilot has no time to tell (the timer is over, suspended by a buzz, or of another question), and with the timer they belong to.
        const startTicks = (open: OpenQuestion): CancelHandle => {
            const scheduleTick = (): CancelHandle => config.scheduler.schedule(() => {
                try {
                    const secondsLeft = config.gamePilot.secondsLeft(open);
                    if (secondsLeft !== undefined) {
                        sendToBuzzersAnd(registry.admin(), { type: "timer_tick", remaining_seconds: secondsLeft });
                        next = scheduleTick();
                    }
                } catch (failure) {
                    reportTimerFailure(failure);
                }
            }, TICK_INTERVAL_MS);
            let next = scheduleTick();
            return { cancel: () => next.cancel() };
        };
        // The timer of the question that is open: its end after the delay, and its ticks. Cancelling it cancels both.
        const startQuestionTimer = (open: OpenQuestion, delayMs: number, onEnd: () => void): CancelHandle => {
            const ticks = startTicks(open);
            const end = config.scheduler.schedule(onEnd, delayMs);
            return { cancel: () => { ticks.cancel(); end.cancel(); } };
        };
        // The SPEED question nobody buzzed on is closed, then every buzzer and the admin then connected are told that its timer is over. The timer has no message to
        // answer and no connection to close: what the pilot throws is reported, and nothing is sent (the game stays QUESTION_OPEN).
        const closeSpeedQuestion = (open: OpenQuestion) => {
            try {
                const closing = config.gamePilot.closeExpiredSpeedQuestion(open);
                if (closing.kind === "closed") {
                    const admin = registry.admin();
                    sendToBuzzersAnd(admin, { type: "timer_end" });
                    systemSounds.toBuzzers("TIMER_END");
                    sendSpeedResults(closing.question, admin);
                }
            } catch (failure) {
                reportTimerFailure(failure);
            }
        };
        const refuseControl = () => {
            socket.send(JSON.stringify(WS_ERROR_INVALID_STATE));
        };
        // The title goes to every buzzer and to the admin, whose message it answers.
        const announceTitle: AdminTreatment = (_message, admin) => {
            const announcement = config.gamePilot.announceTitle();
            if (announcement.kind === "announced") {
                sendToBuzzersAnd(admin, { type: "question_title", ...announcement.question });
            } else if (announcement.kind === "opened") {
                sendToBuzzersAnd(admin, { type: "question_open", ...announcement.question });
                questionTimer = startQuestionTimer(announcement.open, TimeLimit.ofSeconds(announcement.question.time_limit).milliseconds, () => closeSpeedQuestion(announcement.open));
            } else if (announcement.kind === "no_more_questions") {
                socket.send(JSON.stringify(WS_ERROR_NO_MORE_QUESTIONS));
            } else {
                refuseControl();
            }
        };
        // The choices go to every buzzer and to the admin, whose message they answer; the timer of the question starts, and its end goes to every buzzer and to the admin then connected.
        const revealChoices: AdminTreatment = (_message, admin) => {
            const revelation = config.gamePilot.revealChoices();
            if (revelation.kind === "revealed") {
                sendToBuzzersAnd(admin, { type: "question_choices", ...revelation.question });
                questionTimer = startQuestionTimer(revelation.open, TimeLimit.ofSeconds(revelation.question.time_limit).milliseconds, () => announceTimerEnd(revelation.open));
            } else {
                refuseControl();
            }
        };
        // The question is closed: its timer is cancelled and the scores saved are reported. Each buzzer connected of a participant is sent the result of that
        // participant, and the admin whose message it answers the result of everyone; a participant whose buzzer is not connected is sent nothing, and nothing is replayed
        // to it later. The admin is refused when the question is not open, or when answers are pending and its timer is running.
        const correctQuestion: AdminTreatment = (_message, admin) => {
            const correction = config.gamePilot.correctQuestion();
            if (correction.kind === "corrected") {
                questionTimer?.cancel();
                config.wsEventReporter.scoresSaved({
                    game_id: correction.game_id, question_index: correction.question_index, participants_count: correction.participants_count
                });
                sendResults(correction, admin);
            } else if (correction.kind === "answers_pending") {
                socket.send(JSON.stringify(WS_ERROR_ANSWERS_PENDING));
            } else {
                refuseControl();
            }
        };
        // The SPEED question is closed: each buzzer connected of a participant is sent the result of that participant, with the correct answer as the question stores it
        // and no answer of the player, and the admin given is sent the summary, which has no correct answer; nothing is replayed to a buzzer that is not connected.
        const sendSpeedResults = (question: ClosedSpeedQuestion, admin: Recipient | undefined) => {
            question.results.forEach(result => sendResultTo(result.buzzer_sub, result.correct, speedQuestionResultOf(question.correct_answer, result)));
            const { winner } = question;
            if (admin !== undefined) {
                sendToOne(admin, {
                    type: "question_result_summary",
                    winner: winner === null ? null : {
                        participant_order: winner.participant_order, participant_name: winner.participant_name, time_ms: winner.time_ms, points_earned: winner.points_earned,
                        cumulative_score: winner.cumulative_score
                    },
                    buzzers: question.buzzers, ranking: question.ranking
                });
            }
        };
        // The answer of the buzzer that holds the question is validated: the scores saved are reported and the results go out. The admin is refused when no buzzer holds the question.
        const validateAnswer: AdminTreatment = (_message, admin) => {
            const validation = config.gamePilot.validateAnswer();
            if (validation.kind === "validated") {
                cancelHolderGraces();
                config.wsEventReporter.scoresSaved({ game_id: validation.question.game_id, question_index: validation.question.question_index, participants_count: 1 });
                sendSpeedResults(validation.question, admin);
            } else {
                refuseControl();
            }
        };
        // The answer of the buzzer that holds the question is invalidated: that buzzer is told, then either the question closes and the results go out, with no
        // buzz_unlocked, or it is put back in play: its timer runs again with the time left and every buzzer not invalidated, and the admin, are told they may buzz.
        const sendInvalidation = (invalidation: Exclude<SpeedAnswerInvalidation, { kind: "invalid_state" }>, admin: Recipient | undefined) => {
            sendToBuzzerOf(invalidation.invalidated_sub, { type: "buzz_invalidated" });
            systemSounds.toBuzzer(invalidation.invalidated_sub, "BUZZ_INVALIDATED");
            if (invalidation.kind === "closed") {
                sendSpeedResults(invalidation.question, admin);
                return;
            }
            questionTimer = startQuestionTimer(invalidation.open, invalidation.remaining_ms, () => closeSpeedQuestion(invalidation.open));
            sendToBuzzersAnd(admin, { type: "buzz_unlocked", remaining_seconds: invalidation.remaining_seconds }, invalidation.invalidated_subs);
        };
        const invalidateAnswer: AdminTreatment = (_message, admin) => {
            const invalidation = config.gamePilot.invalidateAnswer();
            if (invalidation.kind === "invalid_state") {
                refuseControl();
                return;
            }
            cancelHolderGraces();
            sendInvalidation(invalidation, admin);
        };
        // The buzzer that holds the question left and did not come back: as if the admin had invalidated its answer, and nobody is refused. A buzzer that does not hold it changes nothing.
        const freeQuestionHeldBy = (sub: BuzzerSub) => {
            const invalidation = config.gamePilot.invalidateAnswer(sub);
            if (invalidation.kind !== "invalid_state") {
                sendInvalidation(invalidation, registry.admin());
            }
        };
        // The buzzer left: its question is kept for it during the delay of grace, with nobody told. A buzzer back by then, or an admin who decided meanwhile, ends the wait for good;
        // the timer has no message to answer and no connection to close, so what the pilot throws is reported like the throw of any timer.
        const startHolderGrace = (sub: BuzzerSub) => {
            holderGraces.get(sub)?.cancel();
            holderGraces.set(sub, config.scheduler.schedule(() => {
                try {
                    if (registry.buzzer(sub) === undefined) {
                        freeQuestionHeldBy(sub);
                    }
                } catch (failure) {
                    reportTimerFailure(failure);
                }
            }, HOLDER_GRACE_MS));
        };
        const cancelHolderGraces = () => {
            holderGraces.forEach(grace => grace.cancel());
        };
        // The next question opens without any message. After the last question the game is completed, and every buzzer connected, whether or not it has a participant,
        // and the admin whose message it answers are sent the final ranking; the admin is refused when the question is not closed.
        const moveToNextQuestion: AdminTreatment = (_message, admin) => {
            const move = config.gamePilot.moveToNextQuestion();
            if (move.kind === "completed") {
                sendToBuzzersAnd(admin, { type: "game_completed", ranking: move.ranking });
                systemSounds.toBuzzers("GAME_END");
            } else if (move.kind === "invalid_state") {
                refuseControl();
            }
        };
        // The ranking between two questions goes to every buzzer connected, whether or not it has a participant, and to the admin whose message it answers; nothing is
        // replayed to a buzzer that is not connected. The admin is refused when the game is not between two questions.
        const sendIntermediateRanking: AdminTreatment = async (_message, admin) => {
            const outcome = await config.gamePilot.intermediateRanking();
            if (outcome.kind === "ranked") {
                config.wsEventReporter.intermediateRankingRequested({ game_id: outcome.game_id, game_status: outcome.game_status, ranking_size: outcome.ranking.length });
                sendToBuzzersAnd(admin, { type: "intermediate_ranking", ranking: outcome.ranking });
            } else {
                refuseControl();
            }
        };
        const sendResults = (correction: CorrectedQuestion, admin: Recipient) => {
            correction.results.forEach(result => sendResultTo(result.buzzer_sub, result.correct, mcqQuestionResultOf(correction.correct_answer, result)));
            sendToOne(admin, {
                type: "question_result_summary", correct_answer: correction.correct_answer,
                results: correction.results.map(result => ({
                    participant_order: result.participant_order, participant_name: result.participant_name, answer: result.answer, time_ms: result.time_ms,
                    correct: result.correct, points_earned: result.points_earned, cumulative_score: result.cumulative_score
                })),
                ranking: correction.ranking
            });
        };
        // The buzzer is told that its buzz locked the question, and every other buzzer and the admin, if one is connected, whose buzz it is.
        const recordBuzz = (_message: AcceptedFields, { sub, username }: BuzzerIdentity) => {
            const buzz = config.gamePilot.buzz({ sub, username });
            if (buzz.kind === "locked") {
                questionTimer?.cancel();
                config.wsEventReporter.buzzReceived({
                    game_id: buzz.game_id, question_index: buzz.question_index, participant_order: buzz.participant_order, time_ms: buzz.time_ms
                });
                socket.send(JSON.stringify({ type: "buzz_accepted", remaining_seconds: buzz.remaining_seconds }));
                systemSounds.toBuzzer(sub, "BUZZ_PRESSED");
                sendToBuzzersAnd(registry.admin(), {
                    type: "buzz_locked", buzzer_username: username, participant_order: buzz.participant_order, participant_name: buzz.participant_name, remaining_seconds: buzz.remaining_seconds
                }, [sub]);
                systemSounds.toBuzzers("BUZZ_LOCKED", [sub]);
            } else {
                config.wsEventReporter.buzzIgnored({ reason: buzz.reason, game_id: buzz.game_id, participant_order: buzz.participant_order, sub });
            }
        };
        // The admin is told once per question that every player required has answered; the pilot says when. Without an admin the pilot is not asked,
        // so that the admin who authenticates next is the one told.
        const announceAllAnswered = () => {
            const admin = registry.admin();
            if (admin !== undefined && config.gamePilot.announceAllAnswered()) {
                sendToOne(admin, { type: "all_answered" });
            }
        };
        const session = new ConnectionSession(socket, request.ip, config, announceAllAnswered, startHolderGrace, sendGameState);
        // The buzzer is told that its answer was taken, and the admin, if one is connected, who answered what; an answer ignored is only reported.
        const recordAnswer = ({ value }: AcceptedFields, { sub }: BuzzerIdentity) => {
            const recording = config.gamePilot.recordAnswer(sub, value);
            if (recording.kind === "ignored") {
                config.wsEventReporter.answerIgnored({ reason: recording.reason, game_id: recording.game_id, participant_order: recording.participant_order, sub });
                return;
            }
            socket.send(JSON.stringify({ type: "answer_received" }));
            const admin = registry.admin();
            if (admin !== undefined) {
                sendToOne(admin, {
                    type: "player_answered",
                    participant_order: recording.participant_order,
                    participant_name: recording.participant_name,
                    answer: recording.answer,
                    time_ms: recording.time_ms
                });
            }
            announceAllAnswered();
        };
        const refuseSoundField = (field: "sound_id" | "targets") => {
            socket.send(JSON.stringify(field === "targets" ? WS_ERROR_INVALID_TARGETS : WS_ERROR_INVALID_SOUND_ID));
        };
        // The admin asks for a sound: the buzzers connected that it names, or every one when it names none, are played it; the admin is told nothing, but when its
        // request is refused: a field of the wrong type, a sound_id missing or out of the catalogue.
        const playRequestedSound = ({ sound_id, targets }: AcceptedFields) => {
            const request = parseSoundRequest(sound_id, targets);
            if (request.kind === "valid") {
                systemSounds.requested(request.soundId, request.usernames);
            } else if (request.kind === "unknown_sound") {
                socket.send(JSON.stringify(WS_ERROR_UNKNOWN_SYSTEM_SOUND));
            } else {
                refuseSoundField(request.field);
            }
        };
        // The media of the question to come goes to every buzzer and to the admin, whose message it answers, with the absolute URL of its file.
        const announceMedia: AdminTreatment = ({ media }, admin) => {
            if (media !== "image" && media !== "sound") {
                socket.send(JSON.stringify(WS_ERROR_INVALID_MEDIA));
                return;
            }
            const lookup = config.gamePilot.announceMedia(media);
            if (lookup.kind === "found") {
                const targetsReached = sendToBuzzersAnd(admin, questionMediaOf(config.mediaBaseUrl, { question_index: lookup.question_index, media, path: lookup.path }));
                config.wsEventReporter.questionMediaSent({ question_index: lookup.question_index, media, targets_reached: targetsReached });
            } else if (lookup.kind === "media_not_found") {
                socket.send(JSON.stringify(WS_ERROR_MEDIA_NOT_FOUND));
            } else if (lookup.kind === "no_more_questions") {
                socket.send(JSON.stringify(WS_ERROR_NO_MORE_QUESTIONS));
            } else {
                refuseControl();
            }
        };
        // The admin plays a jingle: the buzzers connected that it names, or every one when it names none, are sent the absolute URL of its file; the admin is told
        // nothing, but when its request is refused: a field of the wrong type, a sound_id missing or not a UUID, then a jingle that is not in the database.
        const playJingle = ({ sound_id, targets }: AcceptedFields) => {
            const fields = readSoundFields(sound_id, targets);
            if (fields.kind === "invalid_field") {
                refuseSoundField(fields.field);
                return;
            }
            if (!config.uuidValidator.validate(fields.soundId)) {
                refuseSoundField("sound_id");
                return;
            }
            const { soundId, usernames } = fields;
            const path = config.jinglePaths.pathOf(soundId);
            if (path === undefined) {
                socket.send(JSON.stringify(WS_ERROR_SOUND_NOT_FOUND));
                return;
            }
            jinglePlayer.play(soundId, config.mediaBaseUrl + path, usernames);
        };
        // A well-formed message of the right role without a treatment here is accepted without effect: each treatment is plugged here by the slice that brings it.
        // A treatment is given who sent the message: the admin for the messages of the admin, the buzzer, with its subject, for the messages of a buzzer.
        const adminTreatments = new Map<string, AdminTreatment>([
            ["trigger_title", announceTitle],
            ["trigger_choices", revealChoices],
            ["trigger_correction", correctQuestion],
            ["trigger_next_question", moveToNextQuestion],
            ["validate_answer", validateAnswer],
            ["invalidate_answer", invalidateAnswer],
            ["trigger_intermediate_ranking", sendIntermediateRanking],
            ["trigger_system_sound", playRequestedSound],
            ["trigger_media", announceMedia],
            ["play_sound", playJingle]
        ]);
        const buzzerTreatments = new Map<string, (message: AcceptedFields, buzzer: BuzzerIdentity) => void>([
            ["answer", recordAnswer],
            ["buzz", recordBuzz]
        ]);
        const treat = async (message: AcceptedFields & { type: string, identity: SessionIdentity }) => {
            const { identity } = message;
            await (identity.role === UserRole.ADMIN ? adminTreatments.get(message.type)?.(message, { ws: socket, username: identity.username }) : buzzerTreatments.get(message.type)?.(message, identity));
        };
        const routeMessage = async (data: RawData) => {
            const verdict = classifyIncomingMessage(rawDataToString(data), session.identity);
            if (verdict.kind === "ignored") {
                config.wsEventReporter.messageIgnored(request.ip, verdict.reason);
            } else if (verdict.kind === "malformed_token") {
                config.wsEventReporter.messageIgnored(request.ip, verdict.reason);
                socket.send(JSON.stringify(WS_ERROR_INVALID_TOKEN));
            } else if (verdict.kind === "request_game_state") {
                await answerGameStateRequest();
            } else if (verdict.kind === "auth_refresh") {
                session.refresh(verdict.token, verdict.identity);
            } else {
                await treat(verdict);
            }
        };
        const treatMessage = async (data: RawData) => {
            try {
                if (session.authenticated) {
                    await routeMessage(data);
                    return;
                }
                await session.authenticate(data);
            } catch (failure) {
                if (!tellGameInError(failure)) {
                    config.wsEventReporter.internalError(request.ip);
                    socket.close(WS_CLOSE_INTERNAL_ERROR.code, WS_CLOSE_INTERNAL_ERROR.reason);
                }
            }
        };
        // Each message received is given its correlation id before anything else is done with it: every line written while it is treated, awaited work included, carries it (US-022 CA-23, CA-24).
        const handleMessage = (data: RawData) => withCorrelationId(config.messageIds.generate(), () => treatMessage(data));
        socket.on('message', (data) => { void handleMessage(data); });
        socket.on('close', () => { session.close(); });
    });
}
