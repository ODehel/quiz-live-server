import { UserRole } from "../users/user-role";
import { SessionIdentity } from "./session-identity";
import { IgnoredMessageReason } from "./ws-event-reporter.interface";
import { ClientMessageFields, parseClientMessage } from "./client-message";

// What a well-formed message of the right role carries for its treatment, whatever its type: each treatment reads its own fields.
export interface AcceptedFields {
    value: unknown;
    sound_id: unknown;
    targets: unknown;
    media: unknown;
}

// The identity of the sender comes with a message that only a registered connection may send: its role was checked, so the treatment reads who it is without a cast.
export type IncomingMessageVerdict =
    | { kind: "request_game_state", identity: SessionIdentity }
    | { kind: "auth_refresh", token: string, identity: SessionIdentity }
    | ({ kind: "accepted", type: string, identity: SessionIdentity } & AcceptedFields)
    | { kind: "ignored", reason: IgnoredMessageReason }
    | { kind: "malformed_token", reason: IgnoredMessageReason };

// The role that may send each message of an authenticated client; request_game_state and auth_refresh are open to both and classified apart.
const SENDER_BY_TYPE = new Map<string, UserRole>([
    ["trigger_title", UserRole.ADMIN],
    ["trigger_choices", UserRole.ADMIN],
    ["trigger_correction", UserRole.ADMIN],
    ["trigger_next_question", UserRole.ADMIN],
    ["validate_answer", UserRole.ADMIN],
    ["invalidate_answer", UserRole.ADMIN],
    ["trigger_intermediate_ranking", UserRole.ADMIN],
    ["trigger_system_sound", UserRole.ADMIN],
    ["trigger_media", UserRole.ADMIN],
    ["play_sound", UserRole.ADMIN],
    ["answer", UserRole.PLAYER],
    ["buzz", UserRole.PLAYER]
]);

// The verdict on a message that its sender may not send: its role does not allow it, or is not known yet.
const NOT_PERMITTED: IncomingMessageVerdict = { kind: "ignored", reason: "not_permitted_for_role" };

// A request_game_state is open to both roles, but only to a connection that is registered: the state is not told to a client whose authentication is not over (US-009 CA-22).
function classifyGameStateRequest(identity: SessionIdentity | undefined): IncomingMessageVerdict {
    return identity === undefined ? NOT_PERMITTED : { kind: "request_game_state", identity };
}

// An auth_refresh is open to both roles, but only to a connection that is registered: its identity is known.
function classifyAuthRefresh(token: unknown, identity: SessionIdentity | undefined): IncomingMessageVerdict {
    if (typeof token !== "string") {
        return { kind: "malformed_token", reason: "invalid_message" };
    }
    return identity === undefined ? NOT_PERMITTED : { kind: "auth_refresh", token, identity };
}

// A message of a known type is accepted from the connection whose role may send it, with its identity; from any other, it is ignored.
function classifyKnownType(type: string, sender: UserRole, message: ClientMessageFields, identity: SessionIdentity | undefined): IncomingMessageVerdict {
    return sender === identity?.role
        ? { kind: "accepted", type, identity, value: message.value, sound_id: message.sound_id, targets: message.targets, media: message.media }
        : NOT_PERMITTED;
}

export function classifyIncomingMessage(raw: string, identity: SessionIdentity | undefined): IncomingMessageVerdict {
    const message = parseClientMessage(raw);
    if (message === null) {
        return { kind: "ignored", reason: "invalid_message" };
    }
    if (message.type === "request_game_state") {
        return classifyGameStateRequest(identity);
    }
    if (message.type === "auth_refresh") {
        return classifyAuthRefresh(message.token, identity);
    }
    const type = message.type;
    const sender = typeof type === "string" ? SENDER_BY_TYPE.get(type) : undefined;
    if (typeof type !== "string" || sender === undefined) {
        return { kind: "ignored", reason: "unknown_type" };
    }
    return classifyKnownType(type, sender, message, identity);
}
