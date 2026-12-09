import { Network } from "./network.interface";

// The address of the hub on the network (US-001/CA-3): the first IPv4 address of the machine that is not internal; undefined when there is none (CA-4).
export function firstExternalIpv4(network: Network): string | undefined {
    return Object.values(network.networkInterfaces()).flat().find(iface => iface?.family === 'IPv4' && !iface.internal)?.address;
}
