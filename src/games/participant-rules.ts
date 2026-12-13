import { isPresent } from "../common/find-body-refusal";
import { Game } from "./game.interface";
import { ValidationError } from "./validation-error";

const MIN_PARTICIPANTS = 1;
export const MAX_PARTICIPANTS = 10;
const MAX_NAME_LENGTH = 50;

// The first value that appears again, in the order of the list; undefined when each appears once.
export function firstRepeated<T>(values: T[]): T | undefined {
    return values.find((value, index) => values.indexOf(value) < index);
}

// An object of an order and a name, nothing else, once the type of its fields is judged.
export function isParticipant(entry: Record<string, unknown>): entry is Record<string, unknown> & Game["participants"][number] {
    return Object.keys(entry).length === 2 && isPresent(entry.order) && isPresent(entry.name);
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
    if (participants.some(name => typeof name !== "string" || [...name].length < 1 || [...name].length > MAX_NAME_LENGTH)) {
        throw new ValidationError(`Participant name must be a string of 1 to ${MAX_NAME_LENGTH} characters.`);
    }
}

export function rejectDuplicateNames(participants: string[]): void {
    const repeated = firstRepeated(participants);
    if (repeated !== undefined) {
        throw new ValidationError(`Participant name "${repeated}" is not unique.`);
    }
}
