import { ConnectionRegistry } from "./connection-registry";
import { WS_CLOSE_INTERNAL_ERROR } from "./ws-close-codes";

export type Buzzer = ReturnType<ConnectionRegistry["players"]>[number];

// What the delivery of a sound tells: each buzzer whose socket threw, then the number of buzzers reached, or that there was no buzzer to reach.
interface DeliveryReports {
    sendFailed(username: string, error: string): void;
    sent(targetsReached: number): void;
    noTargets(): void;
}

// The buzzers that the master asks for a sound: every buzzer connected when no username is given, else the buzzers connected that the usernames name, once each.
// A username that is no buzzer connected (the admin's, or an unknown one) is given to notConnected, once.
export function requestedBuzzers(buzzers: Buzzer[], usernames: string[], notConnected: (username: string) => void): Buzzer[] {
    [...new Set(usernames)].filter(username => !buzzers.some(buzzer => buzzer.username === username)).forEach(notConnected);
    return usernames.length === 0 ? buzzers : buzzers.filter(buzzer => usernames.includes(buzzer.username));
}

// The message goes to each buzzer given. The event that the sound goes with is told already: a buzzer that cannot be sent the message is reported,
// nothing is thrown, and the others are sent it.
export function deliver(buzzers: Buzzer[], message: string, reports: DeliveryReports): void {
    const reached = buzzers.filter(buzzer => sendTo(buzzer, message, reports));
    if (buzzers.length === 0) {
        reports.noTargets();
    } else {
        reports.sent(reached.length);
    }
}

// What a message can be sent to: a buzzer, or the admin, as the registry knows them.
export type Recipient = Pick<Buzzer, "ws" | "username">;

// The message goes to one recipient: true when it was sent, else the failure is reported, nothing is thrown, and false.
export function sendTo(buzzer: Recipient, message: string, reports: Pick<DeliveryReports, "sendFailed">): boolean {
    try {
        buzzer.ws.send(message);
        return true;
    } catch (error) {
        reports.sendFailed(buzzer.username, error instanceof Error ? error.message : String(error));
        return false;
    }
}

// The socket of a buzzer that missed a message is closed with 1011 (US-019 CA-49): the buzzer reconnects and is replayed what it missed.
// A socket that throws as it is closed is left as it is: nothing is thrown, the other recipients are still sent the message.
export function closeMissedBuzzer(buzzer: Recipient): void {
    try {
        buzzer.ws.close(WS_CLOSE_INTERNAL_ERROR.code, WS_CLOSE_INTERNAL_ERROR.reason);
    } catch {
        // The socket is broken already: there is nothing more to close.
    }
}
