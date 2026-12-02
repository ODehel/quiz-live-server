import { readFileSync } from "node:fs";

const UNKNOWN_VERSION = "unknown"

export function readPackageVersion(packageJsonPath: string, logger: { warn(message: string): void }): string {
    const version = versionFieldOf(packageJsonPath)
    if (typeof version === "string") return version
    logger.warn(`Unable to read the version from ${packageJsonPath}: the health check reports "${UNKNOWN_VERSION}".`)
    return UNKNOWN_VERSION
}

function versionFieldOf(packageJsonPath: string): unknown {
    try {
        const content = JSON.parse(readFileSync(packageJsonPath, "utf8")) as { version?: unknown } | null
        return content?.version
    } catch {
        return undefined
    }
}
