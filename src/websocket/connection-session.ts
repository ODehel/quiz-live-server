import { RawData, WebSocket } from "ws";
import { Participant } from "../authentication/participant.interface";
import { CancelHandle } from "../common/scheduler.interface";
import { BuzzerSub, buzzerSubOf } from "../games/buzzer-sub";
import { GameState, ReplayedMessage, ResumedGame } from "../games/game-pilot.interface";
import { toRoleLabel } from "../users/role-label";
import { UserRole } from "../users/user-role";
import { startHeartbeat } from "./heartbeat";
import { parseClientMessage } from "./client-message";
import { questionMediaOf, QuestionMediaMessage } from "./question-media";
import { startTokenExpiry } from "./token-expiry";
import { startTokenExpiryWarning } from "./token-expiry-warning";
import { rawDataToString } from "./raw-data-to-string";
import { refuseRenewal } from "./token-refresh";
import { WS_CLOSE_INVALID_TOKEN, WS_CLOSE_TOKEN_EXPIRED } from "./ws-close-codes";
import { WsRouteConfiguration } from "./ws-route-configuration.interface";

// What a buzzer is told of the game in progress right after auth_success: game_resumed, then the replay of the question in play, then the media of the question to come.
// The game is the one of the journal of the game_resumed sent (US-019 CA-25); it is not sent.
interface BuzzerNews {
    resumed: ResumedGame;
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
    #username: string | undefined;
    #role: UserRole | undefined;
    // The subject of the buzzer once registered, as the registry keeps it and the route reads it; none for the admin.
    #buzzerSub: BuzzerSub | undefined;
    private readonly authenticationDelay: CancelHandle;
    #heartbeat: CancelHandle | undefined;
    #tokenExpiryWarning: CancelHandle | undefined;
    #tokenExpiry: CancelHandle | undefined;

    constructor(
        private readonly socket: WebSocket,
        private readonly ip: string,
        private readonly config: WsRouteConfiguration,
        private readonly announceAllAnswered: () => void,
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

    // The subject of the buzzer, made once at the registration; undefined before it and for the admin.
    get buzzerSub(): BuzzerSub | undefined {
        return this.#buzzerSub;
    }

    get username(): string | undefined {
        return this.#username;
    }

    get role(): UserRole | undefined {
        return this.#role;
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
        const inspection = this.config.tokenValidator.inspectToken(token);
        if (inspection.reason === "expired") {
            this.config.wsEventReporter.tokenExpired(this.ip);
            this.socket.close(WS_CLOSE_TOKEN_EXPIRED.code, WS_CLOSE_TOKEN_EXPIRED.reason);
            return;
        }
        if (!inspection.valid) {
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
        // The subject of a buzzer is made a BuzzerSub once, here: the replay, the registry and the route read this one.
        const buzzerSub = participant.role === UserRole.ADMIN ? undefined : buzzerSubOf(this.#subject);
        const gameState = buzzerSub === undefined ? await this.config.gamePilot.adminGameState() : undefined;
        const buzzerNews = this.buzzerNews(buzzerSub);
        if (!this.admit(participant, buzzerSub)) {
            return;
        }
        this.announce(participant, token, gameState, buzzerNews);
        this.announceAllAnswered();
    }

    // The client renews the token of its connection: the token is refused, with an error and the closing of the connection, or the connection goes on.
    // A renewal read on a connection already closing, such as one whose token just expired, is ignored (US-021, race between token_expired and auth_refresh).
    refresh(token: string): void {
        if (this.socket.readyState !== WebSocket.OPEN) {
            return;
        }
        const refusal = refuseRenewal(token, this.#subject, this.config);
        if (refusal !== undefined) {
            this.socket.send(JSON.stringify(refusal.error));
            this.socket.close(refusal.close.code, refusal.close.reason);
            return;
        }
        const participant = { username: this.#username as string, role: this.#role as UserRole };
        const expiration = this.config.expirationExtractor.extract(token);
        this.cancelTokenTimers();
        this.sendAuthSuccess(participant, expiration);
        this.startTokenTimers(participant, expiration);
        this.config.wsEventReporter.tokenRefreshed({ username: participant.username, role: toRoleLabel(participant.role) });
    }

    // The same message tells a client that it is authenticated and that its token is renewed: who it is, and the seconds its token still lasts.
    private sendAuthSuccess(participant: Pick<Participant, "username" | "role">, expiration: number): void {
        this.socket.send(JSON.stringify({
            type: "auth_success",
            username: participant.username,
            role: toRoleLabel(participant.role),
            expires_in: Math.floor(expiration - this.config.clock.now().getTime() / 1000)
        }));
    }

    // The two timers of the token, its warning and its expiry, start together on the same expiration (US-021 CA-5, CA-11).
    private startTokenTimers(participant: Pick<Participant, "username" | "role">, expiration: number): void {
        const { scheduler, clock, wsEventReporter } = this.config;
        const holder = { username: participant.username, role: toRoleLabel(participant.role), ip: this.ip, expiration };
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
    private admit(participant: Participant, buzzerSub: BuzzerSub | undefined): boolean {
        if (this.socket.readyState !== WebSocket.OPEN) {
            return false;
        }
        if (!this.register(participant, buzzerSub)) {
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
    private register(participant: Participant, buzzerSub: BuzzerSub | undefined): boolean {
        if (buzzerSub === undefined) {
            this.registerAdmin(participant);
            return true;
        }
        return this.registerBuzzer(participant, buzzerSub);
    }

    // The admin takes the place of the admin connected, whatever its subject: a single admin is connected.
    private registerAdmin(participant: Participant): void {
        const { registry } = this.config;
        const oldAdmin = registry.removeAdmin();
        if (oldAdmin !== undefined) {
            this.replace(oldAdmin);
        }
        this.remember(participant);
        registry.registerAdmin(this.socket, participant.username, () => this.stopTimers());
    }

    // A buzzer takes the place of the connection of the same subject; a new buzzer is refused, registry untouched, when the server is full.
    private registerBuzzer(participant: Participant, sub: BuzzerSub): boolean {
        const { registry } = this.config;
        const existing = registry.buzzer(sub);
        if (existing === undefined && registry.players().length >= this.config.maxConnections) {
            return false;
        }
        if (existing !== undefined) {
            this.replace(existing);
        }
        this.remember(participant);
        this.#buzzerSub = sub;
        registry.registerBuzzer(sub, this.socket, participant.username, () => this.stopTimers());
        return true;
    }

    private remember(participant: Participant): void {
        this.#username = participant.username;
        this.#role = participant.role;
    }

    // The connection replaced stops its timers at once: its peer may be dead and never answer the closing, and the timers would run until the socket gives up.
    private replace(connection: { ws: WebSocket, release?: () => void }): void {
        connection.release?.();
        connection.ws.close(WS_CLOSE_SESSION_REPLACED.code, WS_CLOSE_SESSION_REPLACED.reason);
    }

    // What a buzzer is told of the game in progress right after auth_success, in that order: game_resumed, then the replay of the question in play (US-019 CA-27),
    // then the media of the question to come (CA-41);
    // nothing for the admin, which has no subject of a buzzer, or when no game is in progress. Read in one step, without waiting.
    private buzzerNews(sub: BuzzerSub | undefined): BuzzerNews | undefined {
        if (sub === undefined) {
            return undefined;
        }
        const { gamePilot, mediaBaseUrl } = this.config;
        const resumed = gamePilot.resumptionOf(sub);
        if (resumed === undefined) {
            return undefined;
        }
        const media = gamePilot.mediaToReplay();
        const replayedMedia = media === undefined ? [] : [questionMediaOf(mediaBaseUrl, media)];
        return { resumed, followUp: [...gamePilot.replayOf(sub), ...replayedMedia] };
    }

    private announce(participant: Participant, token: string, gameState: GameState | undefined, buzzerNews: BuzzerNews | undefined): void {
        const { registry, expirationExtractor, wsEventReporter, maxConnections } = this.config;
        const expiration = expirationExtractor.extract(token);
        this.sendAuthSuccess(participant, expiration);
        this.#heartbeat = startHeartbeat(this.socket, this.config.scheduler, wsEventReporter, {
            username: participant.username, role: toRoleLabel(participant.role), ip: this.ip
        });
        if (gameState !== undefined) {
            this.sendGameState(gameState);
        }
        if (buzzerNews !== undefined) {
            this.socket.send(JSON.stringify({ type: "game_resumed", ...buzzerNews.resumed.resumption }));
            wsEventReporter.gameResumedSent({ game_id: buzzerNews.resumed.game_id, username: participant.username });
            buzzerNews.followUp.forEach(message => this.socket.send(JSON.stringify(message)));
        }
        const admin = registry.admin();
        const buzzersConnected = registry.players().length;
        const adminConnected = admin !== undefined;
        if (participant.role !== UserRole.ADMIN) {
            admin?.ws.send(JSON.stringify({ type: "buzzer_connected", username: participant.username }));
        }
        wsEventReporter.authenticated({ buzzersConnected, adminConnected, buzzersMax: maxConnections });
        // The deadlines of the token come last: a token already expired closes the connection at once, and the announcement would be lost.
        this.startTokenTimers(participant, expiration);
    }

    // The heartbeat, the token warning and the token expiry stop, whatever closed the connection and even when a newer one replaced it; then the registry forgets the connection,
    // unless a newer one replaced it, and the admin left is told that a buzzer left.
    close(): void {
        this.stopTimers();
        if (!this.holdsItsPlace()) {
            return;
        }
        this.leavePlace();
        const { registry, wsEventReporter, maxConnections } = this.config;
        // The admin left in the registry is told that a buzzer left; when the admin itself leaves, there is no other one (a second admin replaces the first).
        const admin = registry.admin();
        admin?.ws.send(JSON.stringify({ type: "buzzer_disconnected", username: this.#username }));
        const buzzersConnected = registry.players().length;
        wsEventReporter.disconnected({ buzzersConnected, adminConnected: admin !== undefined, buzzersMax: maxConnections });
        // The handler of an event has no caller to catch what the pilot throws: the failure is reported, the connections stay up.
        try {
            this.announceAllAnswered();
        } catch {
            wsEventReporter.internalError(this.ip);
        }
    }

    // True while this connection holds its place in the registry: false when it was never registered, or when a newer connection took its place.
    private holdsItsPlace(): boolean {
        const { registry } = this.config;
        const place = this.#buzzerSub === undefined ? registry.admin() : registry.buzzer(this.#buzzerSub);
        return place?.ws === this.socket;
    }

    // The registry forgets this connection: the place of its buzzer, or the place of the admin.
    private leavePlace(): void {
        const { registry } = this.config;
        if (this.#buzzerSub === undefined) {
            registry.removeAdmin();
        } else {
            registry.deleteBuzzer(this.#buzzerSub);
        }
    }
}
