import { isJsonObject, isPresent } from "../common/find-body-refusal";
import { Game } from "./game.interface";
import { firstRepeated, isParticipant, MAX_PARTICIPANTS, rejectBadNames } from "./participant-rules";
import { ValidationError } from "./validation-error";

const NOT_A_RENAME = "Participant must be an object with an order and a name.";

// The participants given to a PATCH, each an object of an order and a name, nothing else; a mistyped field is judged before a missing or an unknown one
// (decision #10), each rule on the whole list, in the order of decision #224.
export function renamesOf(entries: unknown[]): Game["participants"] {
    if (entries.length === 0) {
        throw new ValidationError("Game participants must contain at least one entry.");
    }
    if (!entries.every(isJsonObject)) {
        throw new ValidationError(NOT_A_RENAME);
    }
    rejectBadOrders(entries);
    rejectBadNames(entries.map(entry => entry.name).filter(isPresent));
    if (!entries.every(isParticipant)) {
        throw new ValidationError(NOT_A_RENAME);
    }
    const repeated = firstRepeated(entries.map(entry => entry.order));
    if (repeated !== undefined) {
        throw new ValidationError(`Participant order ${repeated} is not unique.`);
    }
    return entries;
}

// An order given is an integer from 1 to 10 (CA-39), the bound of the participants of a game.
function rejectBadOrders(entries: Record<string, unknown>[]): void {
    if (entries.some(entry => isPresent(entry.order) && (!Number.isInteger(entry.order) || (entry.order as number) < 1 || (entry.order as number) > MAX_PARTICIPANTS))) {
        throw new ValidationError(`Participant order must be an integer from 1 to ${MAX_PARTICIPANTS}.`);
    }
}

// The names of the participants once those given are renamed, by the order of the game, then the orders the game does not have in the order given.
export function namesOnceRenamed(participants: Game["participants"], renamed: Game["participants"]): string[] {
    const names = new Map(participants.map(participant => [participant.order, participant.name]));
    renamed.forEach(rename => names.set(rename.order, rename.name));
    return [...names.values()];
}
