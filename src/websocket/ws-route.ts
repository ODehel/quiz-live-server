import { FastifyInstance } from "fastify";
import '@fastify/websocket';
import { WsRouteConfiguration } from "./ws-route-configuration.interface";
import { toRoleLabel } from "../users/role-label";
import { RawData } from "ws";
import { rawDataToString } from "./raw-data-to-string";
import { UserRole } from "../users/user-role";
import { Participant } from "../authentication/participant.interface";
import { ConnectionRegistry } from "./connection-registry";

const WS_CLOSE_INTERNAL_ERROR = { code: 1011, reason: "Internal server error." } as const;
const WS_CLOSE_INVALID_TOKEN = { code: 4001, reason: "Invalid token." } as const;
const WS_CLOSE_TOKEN_EXPIRED = { code: 4002, reason: "Token expired." } as const;
const WS_CLOSE_AUTH_TIMEOUT = { code: 4003, reason: "Authentication timeout." } as const;
const WS_CLOSE_SESSION_REPLACED = { code: 4004, reason: "Session replaced." } as const;
const WS_CLOSE_SERVER_FULL = { code: 4005, reason: "Server is full." } as const;
const WS_CLOSE_RATE_LIMITED = { code: 4006, reason: "Rate limit exceeded." } as const;

const ADMIN_MESSAGE_TYPES = ["trigger_title", "trigger_choices", "trigger_correction", "trigger_next_question", "validate_answer", "invalidate_answer"];

const BUZZER_MESSAGE_TYPES = ["answer", "buzz"];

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
    const registry = new ConnectionRegistry(config.clock);
    app.get('/ws', { websocket: true }, (socket, request) => {
        if (!config.wsConnectionPolicy.admit(request.ip, config.clock.now())) {
            config.wsEventReporter.rateLimited(request.ip);
            socket.close(WS_CLOSE_RATE_LIMITED.code, WS_CLOSE_RATE_LIMITED.reason);
            return;
        }
        let authenticated = false;
        let subject: string | undefined;
        let username: string | undefined;
        let role: UserRole | undefined;
        config.wsEventReporter.connected(request.ip);
        const schedulerCallback = () => {
            config.wsEventReporter.authenticationTimeout(request.ip);
            socket.close(WS_CLOSE_AUTH_TIMEOUT.code, WS_CLOSE_AUTH_TIMEOUT.reason);
        };
        const handle = config.scheduler.schedule(schedulerCallback, AUTH_TIMEOUT_WS);
        const answerGameStateRequest = (data: RawData) => {
            try {
                const syncMessage = JSON.parse(rawDataToString(data)) as { type?: string } | null;
                if (typeof syncMessage !== "object" || syncMessage === null || Array.isArray(syncMessage)) {
                    config.wsEventReporter.messageIgnored(request.ip, "invalid_message");
                    return;
                }
                if (syncMessage.type === "request_game_state") {
                    const connectedBuzzers = registry.players().map(e => ({ username: e.username }));
                    socket.send(JSON.stringify({ type: "game_state_sync", connected_buzzers: connectedBuzzers }));
                    return;
                }
                if (typeof syncMessage.type === "string" && ADMIN_MESSAGE_TYPES.includes(syncMessage.type)) {
                    if (role !== UserRole.ADMIN) {
                        config.wsEventReporter.messageIgnored(request.ip, "not_permitted_for_role");
                    }
                    return;
                }
                if (typeof syncMessage.type === "string" && BUZZER_MESSAGE_TYPES.includes(syncMessage.type)) {
                    if (role !== UserRole.PLAYER) {
                        config.wsEventReporter.messageIgnored(request.ip, "not_permitted_for_role");
                    }
                    return;
                }
                config.wsEventReporter.messageIgnored(request.ip, "unknown_type");
            } catch {
                config.wsEventReporter.messageIgnored(request.ip, "invalid_message");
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
            if (existing === undefined && registry.size >= config.maxConnections) {
                return false;
            }
            if (existing !== undefined) {
                existing.ws.close(WS_CLOSE_SESSION_REPLACED.code, WS_CLOSE_SESSION_REPLACED.reason);
            }
            username = participant.username;
            role = participant.role;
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
            subject = config.subjectExtractor.extract(token);
            const participant = await config.participantResolver.resolve(subject);
            if (participant === null) {
                rejectInvalidToken();
                return;
            }
            if (!register(subject, participant)) {
                config.wsEventReporter.serverFull(request.ip);
                socket.close(WS_CLOSE_SERVER_FULL.code, WS_CLOSE_SERVER_FULL.reason);
                return;
            }
            announce(participant, token);
        };
        const handleMessage = async (data: RawData) => {
            try {
                if (authenticated) {
                    answerGameStateRequest(data);
                    return;
                }
                authenticated = true;
                handle.cancel();
                await authenticate(data);
            } catch {
                config.wsEventReporter.internalError(request.ip);
                socket.close(WS_CLOSE_INTERNAL_ERROR.code, WS_CLOSE_INTERNAL_ERROR.reason);
            }
        };
        socket.on('message', (data) => { void handleMessage(data); });
        socket.on('close', () => {
            if (subject !== undefined) {
                const leaving = registry.get(subject);
                if (leaving?.ws !== socket) {
                    return;
                }
                registry.delete(subject);
                // The admin left in the registry is told that a buzzer left; when the admin itself leaves, there is no other one (a second admin replaces the first).
                const admin = registry.admin();
                admin?.ws.send(JSON.stringify({ type: "buzzer_disconnected", username }));
                const buzzersConnected = registry.players().length;
                config.wsEventReporter.disconnected({ buzzersConnected, adminConnected: admin !== undefined, buzzersMax: config.maxConnections });
            }
        });
    });
}
