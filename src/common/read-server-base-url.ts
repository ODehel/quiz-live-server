import { firstExternalIpv4 } from "./first-external-ipv4";
import { Network } from "./network.interface";

// US-016/CA-50 and CA-51 (decision #199): SERVER_BASE_URL as it is; absent or empty, the address of the hub that the startup announces, localhost without one.
export function readServerBaseUrl(source: Record<string, string | undefined>, port: number, network: Network): string {
    if (source.SERVER_BASE_URL) {
        return source.SERVER_BASE_URL;
    }
    return `https://${firstExternalIpv4(network) ?? 'localhost'}:${port}`;
}
