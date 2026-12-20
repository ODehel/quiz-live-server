import { createSocket, RemoteInfo } from "node:dgram";
import { once } from "node:events";
import { DiscoveryResponder } from "../common/discovery-responder.interface";

// Listens in UDP on every IPv4 interface (the default address of a udp4 socket) and sends the answer to a datagram back to the address
// and the port it came from (US-023/CA-1 to CA-3). What to answer is given: this adapter only carries the datagrams.
export class UdpDiscoveryResponder implements DiscoveryResponder {
    private readonly socket = createSocket("udp4");

    constructor(private readonly port: number, private readonly answer: (datagram: Buffer) => string | undefined) {
        this.socket.on("message", (datagram, sender) => this.reply(datagram, sender));
    }

    // Rejects with the cause given by the system when the port cannot be bound (US-023/CA-5).
    async start(): Promise<void> {
        const listening = once(this.socket, "listening");
        this.socket.bind({ port: this.port });
        await listening;
    }

    stop(): Promise<void> {
        return new Promise(done => this.socket.close(() => done()));
    }

    private reply(datagram: Buffer, sender: RemoteInfo): void {
        const answer = this.answer(datagram);
        if (answer === undefined) return;
        // A failed send is not retried: the buzzer asks again (US-FW-023, CA-2).
        this.socket.send(answer, sender.port, sender.address, () => { });
    }
}
