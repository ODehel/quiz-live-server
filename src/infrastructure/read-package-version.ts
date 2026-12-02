import { readFileSync } from "node:fs";

export function readPackageVersion(packageJsonPath: string): string {
    return JSON.parse(readFileSync(packageJsonPath, "utf8")).version
}
