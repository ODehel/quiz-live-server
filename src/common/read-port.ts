import { readBoundedInteger } from "./read-bounded-integer";

const LOWEST_PORT = 1;
const HIGHEST_PORT = 65535;

export function readPort(source: Record<string, string | undefined>): number {
    return readPortOf(source, "PORT", "3000");
}

export function readDiscoveryPort(source: Record<string, string | undefined>): number {
    return readPortOf(source, "DISCOVERY_PORT", "47000");
}

// The one rule of a port of the hub (US-001/CA-7), whatever variable names it.
function readPortOf(source: Record<string, string | undefined>, name: string, defaultPort: string): number {
    return readBoundedInteger(source[name] ?? defaultPort, LOWEST_PORT, HIGHEST_PORT, `${name} must be an integer between ${LOWEST_PORT} and ${HIGHEST_PORT}.`);
}
