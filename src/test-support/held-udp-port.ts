import { createSocket } from "node:dgram";
import { once } from "node:events";

// A UDP port held by a socket of the test on every IPv4 interface, where the hub answers the buzzers looking for it (US-023/CA-1).
export async function heldUdpPort(): Promise<{ port: number, release: () => Promise<void> }> {
    const holder = createSocket("udp4");
    const listening = once(holder, "listening");
    holder.bind({ port: 0 });
    await listening;
    return { port: holder.address().port, release: () => new Promise<void>(done => holder.close(() => done())) };
}
