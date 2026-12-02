import { readFileSync } from "node:fs";

export function readPackageVersion(packageJsonPath: string, logger: { warn(message: string): void }): string {
    try {
        return JSON.parse(readFileSync(packageJsonPath, "utf8")).version
    } catch {
        logger.warn(`Unable to read the version from ${packageJsonPath}: the health check reports "unknown".`)
        return "unknown"
    }
}
