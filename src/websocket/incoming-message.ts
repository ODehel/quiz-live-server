import { UserRole } from "../users/user-role";
import { IgnoredMessageReason } from "./ws-event-reporter.interface";

export type IncomingMessageVerdict =
    | { kind: "request_game_state" }
    | { kind: "accepted" }
    | { kind: "ignored", reason: IgnoredMessageReason };

// The role that may send each message of an authenticated client; request_game_state is open to both and answered apart.
const SENDER_BY_TYPE = new Map<string, UserRole>([
    ["trigger_title", UserRole.ADMIN],
    ["trigger_choices", UserRole.ADMIN],
    ["trigger_correction", UserRole.ADMIN],
    ["trigger_next_question", UserRole.ADMIN],
    ["validate_answer", UserRole.ADMIN],
    ["invalidate_answer", UserRole.ADMIN],
    ["answer", UserRole.PLAYER],
    ["buzz", UserRole.PLAYER]
]);

// The message as an object; undefined when the text is not JSON or the JSON is not an object (null, number, string, array).
function parseObject(raw: string): { type?: unknown } | undefined {
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return undefined;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        return undefined;
    }
    return parsed;
}

export function classifyIncomingMessage(raw: string, role: UserRole | undefined): IncomingMessageVerdict {
    const message = parseObject(raw);
    if (message === undefined) {
        return { kind: "ignored", reason: "invalid_message" };
    }
    if (message.type === "request_game_state") {
        return { kind: "request_game_state" };
    }
    const sender = typeof message.type === "string" ? SENDER_BY_TYPE.get(message.type) : undefined;
    if (sender === undefined) {
        return { kind: "ignored", reason: "unknown_type" };
    }
    return sender === role ? { kind: "accepted" } : { kind: "ignored", reason: "not_permitted_for_role" };
}
