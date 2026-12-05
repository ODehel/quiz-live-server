import { RawData, WebSocket } from "ws";
import { Participant } from "../authentication/participant.interface";
import { CancelHandle } from "../common/scheduler.interface";
import { GameResumption, GameState } from "../games/game-pilot.interface";
import { TOKEN_EXPIRED, TOKEN_INVALID, TOKEN_MISMATCH } from "../common/error-codes";
import { toRoleLabel } from "../users/role-label";
import { UserRole } from "../users/user-role";
import { startHeartbeat } from "./heartbeat";
import { startTokenExpiryWarning } from "./token-expiry-warning";
import { rawDataToString } from "./raw-data-to-string";
import { WsRouteConfiguration } from "./ws-route-configuration.interface";

const WS_CLOSE_INVALID_TOKEN = { code: 4001, reason: "Invalid token." } as const;
const WS_CLOSE_TOKEN_EXPIRED = { code: 4002, reason: "Token expired." } as const;
const WS_CLOSE_AUTH_TIMEOUT = { code: 4003, reason: "Authentication timeout." } as const;
const WS_CLOSE_SESSION_REPLACED = { code: 4004, reason: "Session replaced." } as const;
const WS_CLOSE_SERVER_FULL = { code: 4005, reason: "Server is full." } as const;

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

// What one connection is: its authentication, which must begin within a delay, and, once registered, who it is.
// The connection is reported and the delay starts when the session is created.
export class ConnectionSession {
    #authenticated = false;
    #subject: string | undefined;
    #username: string | undefined;
    #role: UserRole | undefined;
    private readonly authenticationDelay: CancelHandle;
    #heartbeat: CancelHandle | undefined;
    #tokenExpiryWarning: CancelHandle | undefined;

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

    get subject(): string | undefined {
        return this.#subject;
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
        const gameState = participant.role === UserRole.ADMIN ? await this.config.gamePilot.adminGameState() : undefined;
        const resumption = participant.role === UserRole.ADMIN ? undefined : this.config.gamePilot.resumptionOf(this.#subject);
        if (!this.admit(this.#subject, participant)) {
            return;
        }
        this.announce(participant, token, gameState, resumption);
        this.announceAllAnswered();
    }

    // The client renews the token of its connection.
    refresh(token: string): void {
        const { expirationExtractor, clock, scheduler, wsEventReporter } = this.config;
        const inspection = this.config.tokenValidator.inspectToken(token);
        if (inspection.reason === "expired") {
            this.socket.send(JSON.stringify({ type: "error", code: TOKEN_EXPIRED, message: "The provided token has already expired." }));
            this.socket.close(WS_CLOSE_TOKEN_EXPIRED.code, WS_CLOSE_TOKEN_EXPIRED.reason);
            return;
        }
        if (!inspection.valid) {
            this.socket.send(JSON.stringify({ type: "error", code: TOKEN_INVALID, message: "The provided token is invalid." }));
            this.socket.close(WS_CLOSE_INVALID_TOKEN.code, WS_CLOSE_INVALID_TOKEN.reason);
            return;
        }
        if (this.config.subjectExtractor.extract(token) !== this.#subject) {
            this.socket.send(JSON.stringify({ type: "error", code: TOKEN_MISMATCH, message: "Token identity does not match the current session." }));
            this.socket.close(WS_CLOSE_INVALID_TOKEN.code, WS_CLOSE_INVALID_TOKEN.reason);
            return;
        }
        const expiration = expirationExtractor.extract(token);
        const role = toRoleLabel(this.#role as UserRole);
        this.#tokenExpiryWarning?.cancel();
        this.socket.send(JSON.stringify({
            type: "auth_success",
            username: this.#username,
            role,
            expires_in: Math.floor(expiration - clock.now().getTime() / 1000)
        }));
        this.#tokenExpiryWarning = startTokenExpiryWarning(this.socket, scheduler, clock, wsEventReporter, { username: this.#username as string, role, ip: this.ip, expiration });
        wsEventReporter.tokenRefreshed({ username: this.#username as string, role });
    }

    // Registers the connection; false, with nothing sent, when the socket closed meanwhile, and false once the socket is closed in 4005 when the server is full.
    private admit(sub: string, participant: Participant): boolean {
        if (this.socket.readyState !== WebSocket.OPEN) {
            return false;
        }
        if (!this.register(sub, participant)) {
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

    // Returns false, registry untouched by the newcomer, when the server is full.
    private register(sub: string, participant: Participant): boolean {
        const { registry } = this.config;
        if (participant.role === UserRole.ADMIN) {
            const oldAdmin = registry.removeAdmin();
            oldAdmin?.ws.close(WS_CLOSE_SESSION_REPLACED.code, WS_CLOSE_SESSION_REPLACED.reason);
        }
        const existing = registry.get(sub);
        if (existing === undefined && participant.role !== UserRole.ADMIN && registry.players().length >= this.config.maxConnections) {
            return false;
        }
        if (existing !== undefined) {
            existing.ws.close(WS_CLOSE_SESSION_REPLACED.code, WS_CLOSE_SESSION_REPLACED.reason);
        }
        this.#username = participant.username;
        this.#role = participant.role;
        registry.register(sub, this.socket, participant);
        return true;
    }

    private announce(participant: Participant, token: string, gameState: GameState | undefined, resumption: GameResumption | undefined): void {
        const { registry, expirationExtractor, clock, wsEventReporter, maxConnections } = this.config;
        const expiration = expirationExtractor.extract(token);
        const now = clock.now().getTime() / 1000;
        const expiresIn = Math.floor(expiration - now);
        this.socket.send(JSON.stringify({
            type: "auth_success",
            username: participant.username,
            role: toRoleLabel(participant.role),
            expires_in: expiresIn
        }));
        this.#heartbeat = startHeartbeat(this.socket, this.config.scheduler, wsEventReporter, {
            username: participant.username, role: toRoleLabel(participant.role), ip: this.ip
        });
        this.#tokenExpiryWarning = startTokenExpiryWarning(this.socket, this.config.scheduler, clock, wsEventReporter, {
            username: participant.username, role: toRoleLabel(participant.role), ip: this.ip, expiration
        });
        if (gameState !== undefined) {
            this.sendGameState(gameState);
        }
        if (resumption !== undefined) {
            this.socket.send(JSON.stringify({ type: "game_resumed", ...resumption }));
        }
        const admin = registry.admin();
        const buzzersConnected = registry.players().length;
        const adminConnected = admin !== undefined;
        admin?.ws.send(JSON.stringify({ type: "buzzer_connected", username: participant.username }));
        wsEventReporter.authenticated({ buzzersConnected, adminConnected, buzzersMax: maxConnections });
    }

    // The heartbeat and the token warning stop, whatever closed the connection and even when a newer one replaced it; then the registry forgets the connection, unless a newer one
    // replaced it, and the admin left is told that a buzzer left.
    close(): void {
        this.#heartbeat?.cancel();
        this.#tokenExpiryWarning?.cancel();
        if (this.#subject === undefined) {
            return;
        }
        const { registry, wsEventReporter, maxConnections } = this.config;
        if (registry.get(this.#subject)?.ws !== this.socket) {
            return;
        }
        registry.delete(this.#subject);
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
}
