// The fields a client may put in a message, none checked yet: each reader checks the fields it needs.
export type ClientMessageFields = { type?: unknown, token?: unknown, value?: unknown, sound_id?: unknown, targets?: unknown, media?: unknown };

// The text of a client message as an object; null when the text is not JSON or the JSON is not an object (number, string, boolean, array; the JSON null is null itself).
export function parseClientMessage(raw: string): ClientMessageFields | null {
    try {
        const parsed: unknown = JSON.parse(raw);
        return typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}
