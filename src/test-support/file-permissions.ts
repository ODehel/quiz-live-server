import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A test may leave a read-only file or directory behind: a directory without write permission cannot be emptied, so every
// permission is given back before the removal (a no-op for what the tests never restricted).
export function restorePermissions(path: string): void {
    try {
        const isDirectory = statSync(path).isDirectory();
        chmodSync(path, isDirectory ? 0o755 : 0o644);
        if (isDirectory) readdirSync(path).forEach(name => restorePermissions(join(path, name)));
    } catch { /* already gone, or not ours to change: the removal reports what matters */ }
}

// The permission tests cannot prove anything where permissions do not apply: root ignores them and Windows does not have
// the POSIX ones. They are skipped, with the reason in the title and on the console, never silently green.
// A final probe covers any other machine where chmod has no effect. Returns the reason to skip, or undefined.
export function filePermissionsSkipReason(): string | undefined {
    if (process.platform === "win32") return "Windows: POSIX file permissions do not apply";
    if (process.getuid?.() === 0) return "running as root: file permissions have no effect";
    const probeDirectory = mkdtempSync(join(tmpdir(), "quiz-permission-probe-"));
    try {
        const file = join(probeDirectory, "file");
        writeFileSync(file, "x");
        chmodSync(file, 0o000);
        let readable = true;
        try { readFileSync(file); } catch { readable = false; }
        if (readable) return "a chmod 000 file can still be read: file permissions have no effect here";
        chmodSync(file, 0o644);
        const folder = join(probeDirectory, "folder");
        mkdirSync(folder);
        chmodSync(folder, 0o555);
        let writable = true;
        try { writeFileSync(join(folder, "file"), "x"); } catch { writable = false; }
        if (writable) return "a file can still be created in a chmod 555 directory: directory permissions have no effect here";
        return undefined;
    } finally {
        restorePermissions(probeDirectory);
        rmSync(probeDirectory, { recursive: true, force: true });
    }
}
