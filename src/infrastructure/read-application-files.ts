import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { ApplicationFiles } from "../common/application-files.interface";

// The files of the Angular build that APPLICATION_DIRECTORY names, read once: no path that a client sends ever reaches the disk (US-025/CA-2).
// Absent or empty, the hub serves no application (CA-1); any other value must lead to a build, or the hub refuses to start (CA-7).
export function readApplicationFiles(directory: string | undefined): ApplicationFiles {
    if (!directory) {
        return new Map();
    }
    if (!existsSync(join(directory, "index.html"))) {
        throw new Error("APPLICATION_DIRECTORY must be the directory of an Angular build, the one that holds index.html.");
    }
    const files = readdirSync(directory, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name));
    return new Map(files.map(file => ["/" + relative(directory, file).split(sep).join("/"), readFileSync(file)]));
}
