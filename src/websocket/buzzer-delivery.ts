import { ConnectionRegistry } from "./connection-registry";

export type Buzzer = ReturnType<ConnectionRegistry["players"]>[number];

// What the delivery of a sound tells: each buzzer whose socket threw, then the number of buzzers reached, or that there was no buzzer to reach.
export interface DeliveryReports {
    sendFailed(username: string, error: string): void;
    sent(targetsReached: number): void;
    noTargets(): void;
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

function sendTo(buzzer: Buzzer, message: string, reports: DeliveryReports): boolean {
    try {
        buzzer.ws.send(message);
        return true;
    } catch (error) {
        reports.sendFailed(buzzer.username, error instanceof Error ? error.message : String(error));
        return false;
    }
}
