import { createSocket, Socket } from "node:dgram";
import { once } from "node:events";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startOnFreePortWith } from "../test-support/hub-on-free-port";
import { UdpDiscoveryResponder } from "./udp-discovery-responder";

// The answer that the responder is given: it names the datagram that it answers, and answers nothing to SILENCE.
function answerNaming(datagram: Buffer): string | undefined {
    const text = datagram.toString();
    return text === "SILENCE" ? undefined : "answer to " + text;
}

// A UDP port held by another socket of the test, on every IPv4 interface, where the responder binds.
async function heldUdpPort(): Promise<Socket> {
    const holder = createSocket("udp4");
    const listening = once(holder, "listening");
    holder.bind({ port: 0 });
    await listening;
    return holder;
}

function closed(socket: Socket): Promise<void> {
    return new Promise(done => socket.close(() => done()));
}

describe("UDP discovery responder", () => {
    let responder: UdpDiscoveryResponder;
    let port: number;
    let buzzer: Socket;

    beforeEach(async () => {
        // The responder is started on a port that is free when probed, by the rule shared by every hub of the tests: another server of the run
        // may take it first, and the responder is then built again on another port.
        ({ hub: responder, port } = await startOnFreePortWith(attemptPort => {
            const attempt = new UdpDiscoveryResponder(attemptPort, answerNaming);
            return { hub: attempt, started: attempt.start().catch(async (failure: unknown) => { await attempt.stop(); throw failure; }) };
        }, (_responder, failure) => (failure as NodeJS.ErrnoException).code === "EADDRINUSE"));
        buzzer = createSocket("udp4");
        const listening = once(buzzer, "listening");
        buzzer.bind({ port: 0, address: "127.0.0.1" });
        await listening;
    });

    afterEach(async () => {
        await closed(buzzer);
        await responder.stop();
    });

    function nextAnswer(): Promise<{ text: string, from: number }> {
        return once(buzzer, "message").then(([datagram, sender]) => ({ text: (datagram as Buffer).toString(), from: (sender as { port: number }).port }));
    }

    it("US-023/CA-2 sends the answer to the address and the port the datagram came from, from its own port", async () => {
        const answer = nextAnswer();

        buzzer.send("BUZZOLIVE?HUB", port, "127.0.0.1");

        expect(await answer).toEqual({ text: "answer to BUZZOLIVE?HUB", from: port });
    });

    it("US-023/CA-3 sends nothing for a datagram without answer, and still answers the next one", async () => {
        const answer = nextAnswer();

        buzzer.send("SILENCE", port, "127.0.0.1");
        buzzer.send("again", port, "127.0.0.1");

        expect(await answer).toEqual({ text: "answer to again", from: port });
    });

    it("US-023 frees its UDP port once stopped", async () => {
        await responder.stop();

        const successor = createSocket("udp4");
        const listening = once(successor, "listening");
        successor.bind({ port });
        await listening;
        await closed(successor);
        responder = new UdpDiscoveryResponder(port, answerNaming);
    });
});

describe("UDP discovery responder on a taken port", () => {
    it("US-023/CA-5 fails to start with the cause given by the system, and stops without failing", async () => {
        const holder = await heldUdpPort();
        const responder = new UdpDiscoveryResponder(holder.address().port, answerNaming);
        try {
            await expect(responder.start()).rejects.toMatchObject({ code: "EADDRINUSE" });
            await expect(responder.stop()).resolves.toBeUndefined();
        } finally {
            await closed(holder);
        }
    });
});
