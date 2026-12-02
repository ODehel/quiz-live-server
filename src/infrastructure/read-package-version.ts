import { readFileSync } from "node:fs";

export function readPackageVersion(packageJsonPath: string, logger: { warn(message: string): void }): string {
    try {
        const version: unknown = JSON.parse(readFileSync(packageJsonPath, "utf8")).version
        if (typeof version === "string") return version
    } catch {
        // Handled below with the other case where no version can be read: the log and the fallback are the same.
    }
    logger.warn(`Unable to read the version from ${packageJsonPath}: the health check reports "unknown".`)
    return "unknown"
}
