import { Participant } from "../authentication/participant.interface";
import { BuzzerSub, buzzerSubOf } from "../games/buzzer-sub";
import { UserRole } from "../users/user-role";

// Who a connection is once it is registered: the admin, which has no subject of a buzzer, or a buzzer, with its subject made once.
// The role tells which one it is, so that reading the subject of a buzzer needs no cast.
export type AdminIdentity = { role: UserRole.ADMIN, username: string };
export type BuzzerIdentity = { role: UserRole.PLAYER, username: string, sub: BuzzerSub };
export type SessionIdentity = AdminIdentity | BuzzerIdentity;

// The identity of a participant of the given subject: the subject is made a BuzzerSub here, for a buzzer only.
export function identityOf(participant: Pick<Participant, "username" | "role">, subject: string): SessionIdentity {
    const { username } = participant;
    return participant.role === UserRole.ADMIN ? { role: UserRole.ADMIN, username } : { role: UserRole.PLAYER, username, sub: buzzerSubOf(subject) };
}
