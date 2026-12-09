import { UserRole } from "../users/user-role";
import { IgnoredMessageReason } from "./ws-event-reporter.interface";

// What a well-formed message of the right role carries for its treatment, whatever its type: each treatment reads its own fields.
export interface AcceptedFields {
    value: unknown;
    sound_id: unknown;
    targets: unknown;
    media: unknown;
}

export type IncomingMessageVerdict =
    | { kind: "request_game_state" }
    | { kind: "auth_refresh", token: string }
    | ({ kind: "accepted", type: string } & AcceptedFields)
    | { kind: "ignored", reason: IgnoredMessageReason };

// The role that may send each message of an authenticated client; request_game_state is open to both and answered apart.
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

// The message as an object; null when the text is not JSON or the JSON is not an object (number, string, array; the JSON null is null itself).
function parseObject(raw: string): { type?: unknown, value?: unknown, token?: unknown, sound_id?: unknown, targets?: unknown, media?: unknown } | null {
    try {
        const parsed: unknown = JSON.parse(raw);
        return typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

// An auth_refresh is open to both roles, but only to a connection that is registered: its role is known.
function classifyAuthRefresh(token: unknown, role: UserRole | undefined): IncomingMessageVerdict {
    if (typeof token !== "string") {
        return { kind: "ignored", reason: "invalid_message" };
    }
    return role === undefined ? { kind: "ignored", reason: "not_permitted_for_role" } : { kind: "auth_refresh", token };
}

export function classifyIncomingMessage(raw: string, role: UserRole | undefined): IncomingMessageVerdict {
    const message = parseObject(raw);
    if (message === null) {
        return { kind: "ignored", reason: "invalid_message" };
    }
    if (message.type === "request_game_state") {
        return { kind: "request_game_state" };
    }
    if (message.type === "auth_refresh") {
        return classifyAuthRefresh(message.token, role);
    }
    const type = message.type;
    const sender = typeof type === "string" ? SENDER_BY_TYPE.get(type) : undefined;
    if (typeof type !== "string" || sender === undefined) {
        return { kind: "ignored", reason: "unknown_type" };
    }
    return sender === role ? { kind: "accepted", type, value: message.value, sound_id: message.sound_id, targets: message.targets, media: message.media } : { kind: "ignored", reason: "not_permitted_for_role" };
}
