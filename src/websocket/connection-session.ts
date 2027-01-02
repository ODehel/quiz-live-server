import { RawData, WebSocket } from "ws";
import { CancelHandle } from "../common/scheduler.interface";
import { GameState, ReplayedMessage, ResumedGame } from "../games/game-pilot.interface";
import { toRoleLabel } from "../users/role-label";
import { BuzzerSub } from "../games/buzzer-sub";
import { UserRole } from "../users/user-role";
import { AdminIdentity, BuzzerIdentity, identityOf, SessionIdentity } from "./session-identity";
import { startHeartbeat } from "./heartbeat";
import { parseClientMessage } from "./client-message";
import { questionMediaOf, QuestionMediaMessage } from "./question-media";
import { startTokenExpiry } from "./token-expiry";
import { startTokenExpiryWarning } from "./token-expiry-warning";
import { rawDataToString } from "./raw-data-to-string";
import { examineToken } from "./token-examination";
import { refuseRenewal } from "./token-refresh";
import { WS_CLOSE_INVALID_TOKEN, WS_CLOSE_TOKEN_EXPIRED } from "./ws-close-codes";
import { ConnectedClient } from "./ws-event-reporter.interface";
import { WsRouteConfiguration } from "./ws-route-configuration.interface";

// What a buzzer is told of the game in progress right after auth_success: game_resumed, then the replay of the question in play, then the media of the question to come.
// The game is the one of the journal of the game_resumed sent (US-019 CA-25); it is not sent. When the last game is over there is no game_resumed, the final ranking alone (CA-54).
interface BuzzerNews {
    resumed: ResumedGame | undefined;
    followUp: Array<ReplayedMessage | QuestionMediaMessage>;
}

const WS_CLOSE_AUTH_TIMEOUT = { code: 4003, reason: "Authentication timeout." } as const;
const WS_CLOSE_SESSION_REPLACED = { code: 4004, reason: "Session replaced." } as const;
const WS_CLOSE_SERVER_FULL = { code: 4005, reason: "Server is full." } as const;

const AUTH_TIMEOUT_WS = 60_000;

// The token of an authentication message; undefined when the message is not JSON, is not of type "auth" or carries no token.
function readAuthToken(data: RawData): string | undefined {
    const message = parseClientMessage(rawDataToString(data));
    if (message?.type !== "auth") {
        return undefined;
    }
    return typeof message.token === "string" ? message.token : undefined;
}

// What one connection is: its authentication, which must begin within a delay, and, once registered, who it is.
// The connection is reported and the delay starts when the session is created.
export class ConnectionSession {
    #authenticated = false;
    #subject: string | undefined;
    // Who the connection is, set once it is registered and never changed after: the route reads it, and so does the connection to find its place again.
    #identity: SessionIdentity | undefined;
    private readonly authenticationDelay: CancelHandle;
    #heartbeat: CancelHandle | undefined;
    #tokenExpiryWarning: CancelHandle | undefined;
    #tokenExpiry: CancelHandle | undefined;

    constructor(
        private readonly socket: WebSocket,
        private readonly ip: string,
        private readonly config: WsRouteConfiguration,
        private readonly announceAllAnswered: () => void,
        private readonly startHolderGrace: (sub: BuzzerSub) => void,
        private readonly sendGameState: (state: GameState) => void
    ) {
        config.wsEventReporter.connected(ip);
        this.authenticationDelay = config.scheduler.schedule(() => {
            config.wsEventReporter.authenticationTimeout(ip);
            socket.close(WS_CLOSE_AUTH_TIMEOUT.code, WS_CLOSE_AUTH_TIMEOUT.reason);
        }, AUTH_TIMEOUT_WS);
    }

    get authenticated(): boolean {
        return this.#authenticated;
    }

    // Who the connection is, made once at the registration; undefined before it, and for a connection that was refused.
    get identity(): SessionIdentity | undefined {
        return this.#identity;
    }

    // The first message of the connection is the one that authenticates it: the delay is over, whatever the message holds.
    async authenticate(data: RawData): Promise<void> {
        this.#authenticated = true;
        this.authenticationDelay.cancel();
        const token = readAuthToken(data);
        if (token === undefined) {
            this.rejectInvalidToken();
            return;
        }
        const examination = examineToken(token, this.config.tokenValidator);
        if (examination === "expired") {
            this.config.wsEventReporter.tokenExpired(this.ip);
            this.socket.close(WS_CLOSE_TOKEN_EXPIRED.code, WS_CLOSE_TOKEN_EXPIRED.reason);
            return;
        }
        if (examination === "invalid") {
            this.rejectInvalidToken();
            return;
        }
        this.#subject = this.config.subjectExtractor.extract(token);
        const participant = await this.config.participantResolver.resolve(this.#subject);
        if (participant === null) {
            this.rejectInvalidToken();
            return;
        }
        // The state of the game is read before the connection is registered: from the registration to the last message of the announcement nothing is awaited, so that no
        // other connection sees this one before it is authenticated. A read that rejects leaves the registry as it was and closes the socket in 1011 (nothing is sent before); a socket that closed meanwhile is not registered.
        // The identity is made once, here, with the subject of a buzzer made a BuzzerSub: the replay, the registry and the route read this one.
        const identity = identityOf(participant, this.#subject);
        const gameState = identity.role === UserRole.ADMIN ? await this.config.gamePilot.adminGameState() : undefined;
        const buzzerNews = await this.buzzerNews(identity);
        if (!this.admit(identity)) {
            return;
        }
        this.announce(identity, token, gameState, buzzerNews);
        this.announceAllAnswered();
    }

    // The client renews the token of its connection, whose identity is the one given: the token is refused, with an error and the closing of the connection, or the connection goes on.
    // A renewal read on a connection already closing, such as one whose token just expired, is ignored (US-021, race between token_expired and auth_refresh).
    refresh(token: string, identity: SessionIdentity): void {
        if (this.socket.readyState !== WebSocket.OPEN) {
            return;
        }
        const refusal = refuseRenewal(token, this.#subject, identity.role, this.config);
        if (refusal !== undefined) {
            this.config.wsEventReporter.tokenRefreshFailed({ username: identity.username, role: toRoleLabel(identity.role), reason: refusal.error.code });
            this.socket.send(JSON.stringify(refusal.error));
            this.socket.close(refusal.close.code, refusal.close.reason);
            return;
        }
        const expiration = this.config.expirationExtractor.extract(token);
        this.cancelTokenTimers();
        this.sendAuthSuccess(identity, expiration);
        this.startTokenTimers(identity, expiration);
        this.config.wsEventReporter.tokenRefreshed({ username: identity.username, role: toRoleLabel(identity.role) });
    }

    // The same message tells a client that it is authenticated and that its token is renewed: who it is, and the seconds its token still lasts.
    private sendAuthSuccess(participant: SessionIdentity, expiration: number): void {
        this.socket.send(JSON.stringify({
            type: "auth_success",
            username: participant.username,
            role: toRoleLabel(participant.role),
            expires_in: Math.floor(expiration - this.config.clock.now().getTime() / 1000)
        }));
    }

    // The two timers of the token, its warning and its expiry, start together on the same expiration (US-021 CA-5, CA-11).
    private startTokenTimers(participant: SessionIdentity, expiration: number): void {
        const { scheduler, clock, wsEventReporter } = this.config;
        const holder = { ...this.clientOf(participant), expiration };
        this.#tokenExpiryWarning = startTokenExpiryWarning(this.socket, scheduler, clock, wsEventReporter, holder);
        this.#tokenExpiry = startTokenExpiry(this.socket, scheduler, clock, wsEventReporter, holder);
    }

    // The heartbeat and the two timers of the token stop, once: a handle is forgotten as it is cancelled.
    private stopTimers(): void {
        this.#heartbeat?.cancel();
        this.#heartbeat = undefined;
        this.cancelTokenTimers();
    }

    // The two timers of the token, its warning and its expiry, stop together; the heartbeat is not theirs (US-021 CA-19).
    private cancelTokenTimers(): void {
        this.#tokenExpiryWarning?.cancel();
        this.#tokenExpiryWarning = undefined;
        this.#tokenExpiry?.cancel();
        this.#tokenExpiry = undefined;
    }

    // Registers the connection; false, with nothing sent, when the socket closed meanwhile, and false once the socket is closed in 4005 when the server is full.
    private admit(identity: SessionIdentity): boolean {
        if (this.socket.readyState !== WebSocket.OPEN) {
            return false;
        }
        if (!this.register(identity)) {
            this.config.wsEventReporter.serverFull(this.ip);
            this.socket.close(WS_CLOSE_SERVER_FULL.code, WS_CLOSE_SERVER_FULL.reason);
            return false;
        }
        return true;
    }

    private rejectInvalidToken(): void {
        this.config.wsEventReporter.invalidToken(this.ip);
        this.socket.close(WS_CLOSE_INVALID_TOKEN.code, WS_CLOSE_INVALID_TOKEN.reason);
    }

    // Returns false, registry untouched by the newcomer, when the server is full; the admin, which has no subject of a buzzer, is always registered.
    private register(identity: SessionIdentity): boolean {
        if (identity.role === UserRole.ADMIN) {
            this.registerAdmin(identity);
            return true;
        }
        return this.registerBuzzer(identity);
    }

    // The admin takes the place of the admin connected, whatever its subject: a single admin is connected.
    private registerAdmin(admin: AdminIdentity): void {
        const { registry } = this.config;
        const oldAdmin = registry.removeAdmin();
        if (oldAdmin !== undefined) {
            this.replace(oldAdmin, UserRole.ADMIN);
        }
        this.#identity = admin;
        registry.registerAdmin(this.socket, admin.username, () => this.stopTimers());
    }

    // A buzzer takes the place of the connection of the same subject; a new buzzer is refused, registry untouched, when the server is full.
    private registerBuzzer(buzzer: BuzzerIdentity): boolean {
        const { registry } = this.config;
        const existing = registry.buzzer(buzzer.sub);
        if (existing === undefined && registry.players().length >= this.config.maxConnections) {
            return false;
        }
        if (existing !== undefined) {
            this.replace(existing, UserRole.PLAYER);
        }
        this.#identity = buzzer;
        registry.registerBuzzer(buzzer.sub, this.socket, buzzer.username, () => this.stopTimers());
        return true;
    }

    // The connection replaced stops its timers at once: its peer may be dead and never answer the closing, and the timers would run until the socket gives up.
    // It is journalised, with its username and role and the IP of the newer connection, and is not disconnected in the journal after it: it no longer holds its place (US-022 CA-38).
    private replace(connection: { ws: WebSocket, username: string, release?: () => void }, role: UserRole): void {
        this.config.wsEventReporter.sessionReplaced({ username: connection.username, role: toRoleLabel(role), ip: this.ip });
        connection.release?.();
        connection.ws.close(WS_CLOSE_SESSION_REPLACED.code, WS_CLOSE_SESSION_REPLACED.reason);
    }

    // What a buzzer is told of the game in progress right after auth_success, in that order: game_resumed, then the replay of the question in play (US-019 CA-27),
    // then the media of the question to come (CA-41);
    // nothing for the admin, which has no subject of a buzzer, or when no game is in progress. Read without waiting, but for the usernames of the buzzers of a game that is over (CA-54).
    private async buzzerNews(identity: SessionIdentity): Promise<BuzzerNews | undefined> {
        if (identity.role === UserRole.ADMIN) {
            return undefined;
        }
        const { sub } = identity;
        const { gamePilot, mediaBaseUrl } = this.config;
        const resumed = gamePilot.resumptionOf(sub);
        if (resumed === undefined) {
            return this.completionNews();
        }
        const media = gamePilot.mediaToReplay();
        const replayedMedia = media === undefined ? [] : [questionMediaOf(mediaBaseUrl(), media)];
        return { resumed, followUp: [...gamePilot.replayOf(sub), ...replayedMedia] };
    }

    // The final ranking of the last game, when it is over, as the only news: game_completed, with no game_resumed (US-019 CA-54).
    private async completionNews(): Promise<BuzzerNews | undefined> {
        const completed = await this.config.gamePilot.completionReplay();
        return completed === undefined ? undefined : { resumed: undefined, followUp: [completed] };
    }

    private announceResumption(resumed: ResumedGame | undefined, identity: SessionIdentity): void {
        if (resumed !== undefined) {
            this.socket.send(JSON.stringify({ type: "game_resumed", ...resumed.resumption }));
            this.config.wsEventReporter.gameResumedSent({ game_id: resumed.game_id, username: identity.username });
        }
    }

    private announce(identity: SessionIdentity, token: string, gameState: GameState | undefined, buzzerNews: BuzzerNews | undefined): void {
        const { registry, expirationExtractor, wsEventReporter, maxConnections } = this.config;
        const expiration = expirationExtractor.extract(token);
        this.sendAuthSuccess(identity, expiration);
        this.#heartbeat = startHeartbeat(this.socket, this.config.scheduler, wsEventReporter, {
            ...this.clientOf(identity)
        });
        if (gameState !== undefined) {
            this.sendGameState(gameState);
        }
        if (buzzerNews !== undefined) {
            this.announceResumption(buzzerNews.resumed, identity);
            buzzerNews.followUp.forEach(message => this.socket.send(JSON.stringify(message)));
        }
        const admin = registry.admin();
        const buzzersConnected = registry.players().length;
        const adminConnected = admin !== undefined;
        if (identity.role !== UserRole.ADMIN) {
            admin?.ws.send(JSON.stringify({ type: "buzzer_connected", username: identity.username }));
        }
        wsEventReporter.authenticated({ ...this.clientOf(identity), buzzersConnected, adminConnected, buzzersMax: maxConnections });
        // The deadlines of the token come last: a token already expired closes the connection at once, and the announcement would be lost.
        this.startTokenTimers(identity, expiration);
    }

    // The heartbeat, the token warning and the token expiry stop, whatever closed the connection and even when a newer one replaced it; then the registry forgets the connection,
    // unless a newer one replaced it, and the admin left is told that a buzzer left.
    close(closeCode: number): void {
        this.stopTimers();
        const identity = this.#identity;
        if (identity === undefined || !this.holdsItsPlace(identity)) {
            return;
        }
        this.leavePlace(identity);
        const { registry, wsEventReporter, maxConnections } = this.config;
        // The admin left in the registry is told that a buzzer left; when the admin itself leaves, there is no other one (a second admin replaces the first).
        const admin = registry.admin();
        admin?.ws.send(JSON.stringify({ type: "buzzer_disconnected", username: identity.username }));
        const buzzersConnected = registry.players().length;
        wsEventReporter.disconnected({ ...this.clientOf(identity), closeCode, buzzersConnected, adminConnected: admin !== undefined, buzzersMax: maxConnections });
        // The handler of an event has no caller to catch what the pilot throws: each failure is reported, the connections stay up, and what follows is still done.
        if (identity.role === UserRole.PLAYER) {
            this.reportingFailure(() => this.startHolderGrace(identity.sub));
        }
        this.reportingFailure(this.announceAllAnswered);
    }

    // Who the connection is and where it comes from, as every line of the journal that names a connection says it.
    private clientOf(identity: SessionIdentity): ConnectedClient {
        return { username: identity.username, role: toRoleLabel(identity.role), ip: this.ip };
    }

    private reportingFailure(action: () => void): void {
        try {
            action();
        } catch {
            this.config.wsEventReporter.internalError(this.ip);
        }
    }

    // True while this connection holds its place in the registry: false when it was never registered, or when a newer connection took its place.
    private holdsItsPlace(identity: SessionIdentity): boolean {
        const { registry } = this.config;
        const place = identity.role === UserRole.ADMIN ? registry.admin() : registry.buzzer(identity.sub);
        return place?.ws === this.socket;
    }

    // The registry forgets this connection: the place of its buzzer, or the place of the admin.
    private leavePlace(identity: SessionIdentity): void {
        const { registry } = this.config;
        if (identity.role === UserRole.ADMIN) {
            registry.removeAdmin();
        } else {
            registry.deleteBuzzer(identity.sub);
        }
    }
}
