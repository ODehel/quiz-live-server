// The request of a buzzer looking for the hub on the network, byte for byte (US-023/CA-2), and nothing else (CA-3).
const DISCOVERY_REQUEST = Buffer.from("BUZZOLIVE?HUB", "ascii");

// The answer to a datagram received on the discovery port: the service and the HTTP port of the hub, on one line of JSON; none to any other datagram.
export function answerToDiscovery(datagram: Buffer, httpPort: number): string | undefined {
    if (!datagram.equals(DISCOVERY_REQUEST)) return undefined;
    return JSON.stringify({ service: "buzzolive-hub", port: httpPort });
}
