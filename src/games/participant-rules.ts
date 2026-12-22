import { Game } from "./game.interface";
import { ValidationError } from "../common/validation-error";

const MIN_PARTICIPANTS = 1;
export const MAX_PARTICIPANTS = 10;
const MAX_NAME_LENGTH = 50;

// The first value that appears again, in the order of the list; undefined when each appears once.
export function firstRepeated<T>(values: T[]): T | undefined {
    return values.find((value, index) => values.indexOf(value) < index);
}

// An order of a participant is an integer from 1 to 10 (CA-39), the bound of the participants of a game.
export function isParticipantOrder(order: unknown): order is number {
    return Number.isInteger(order) && (order as number) >= 1 && (order as number) <= MAX_PARTICIPANTS;
}

// A name of a participant is a string of 1 to 50 characters (CA-9), counted by code point.
function isParticipantName(name: unknown): name is string {
    return typeof name === "string" && [...name].length >= 1 && [...name].length <= MAX_NAME_LENGTH;
}

// An object of an order and a name of a participant, nothing else.
export function isParticipant(entry: Record<string, unknown>): entry is Record<string, unknown> & Game["participants"][number] {
    return Object.keys(entry).length === 2 && isParticipantOrder(entry.order) && isParticipantName(entry.name);
}

// The rules of a list of participants, the same at the creation and at the replacement (CA-8, CA-9, CA-9a, CA-31).
export function rejectBadParticipants(participants: string[]): void {
    rejectBadParticipantCount(participants);
    rejectBadNames(participants);
    rejectDuplicateNames(participants);
}

function rejectBadParticipantCount(participants: string[]): void {
    if (participants.length < MIN_PARTICIPANTS || participants.length > MAX_PARTICIPANTS) {
        throw new ValidationError(`Game participants must contain ${MIN_PARTICIPANTS} to ${MAX_PARTICIPANTS} entries.`);
    }
}

// The names come from a request body: the type of the array says string[], not what its entries are.
export function rejectBadNames(participants: unknown[]): void {
    if (!participants.every(isParticipantName)) {
        throw new ValidationError(`Participant name must be a string of 1 to ${MAX_NAME_LENGTH} characters.`);
    }
}

export function rejectDuplicateNames(participants: string[]): void {
    const repeated = firstRepeated(participants);
    if (repeated !== undefined) {
        throw new ValidationError(`Participant name "${repeated}" is not unique.`);
    }
}
