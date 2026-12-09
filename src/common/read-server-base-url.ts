import { Network } from "./network.interface";

export function readServerBaseUrl(source: Record<string, string | undefined>, _port: number, _network: Network): string {
    return source.SERVER_BASE_URL ?? '';
}
