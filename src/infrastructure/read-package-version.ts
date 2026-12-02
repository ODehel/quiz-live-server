import { readFileSync } from "node:fs";

const UNKNOWN_VERSION = "unknown"

export function readPackageVersion(packageJsonPath: string, logger: { warn(message: string): void }): string {
    try {
        const content = JSON.parse(readFileSync(packageJsonPath, "utf8")) as { version?: unknown } | null
        if (typeof content?.version === "string") return content.version
    } catch {
        // A file that cannot be read or parsed ends like one without a string version: the WARN and the fallback below.
    }
    logger.warn(`Unable to read the version from ${packageJsonPath}: the health check reports "${UNKNOWN_VERSION}".`)
    return UNKNOWN_VERSION
}
