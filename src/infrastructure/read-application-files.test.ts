import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readApplicationFiles } from "./read-application-files";

const REFUSAL = "APPLICATION_DIRECTORY must be the directory of an Angular build, the one that holds index.html.";

describe("The files of the application (US-025)", () => {
    let directory: string;
    beforeEach(() => { directory = mkdtempSync(join(tmpdir(), "quiz-application-")); });
    afterEach(() => { rmSync(directory, { recursive: true }); });

    it.each([["absent", undefined], ["empty", ""]])("US-025/CA-1 are none when the variable is %s", (_name, value) => {
        expect(readApplicationFiles(value)).toEqual(new Map());
    });
    it("US-025/CA-2 are every file of the directory and of those below, by its path in the URL", () => {
        mkdirSync(join(directory, "media", "icons"), { recursive: true });
        writeFileSync(join(directory, "index.html"), "page");
        writeFileSync(join(directory, "media", "icons", "star.svg"), "star");

        expect(readApplicationFiles(directory)).toEqual(new Map([["/index.html", Buffer.from("page")], ["/media/icons/star.svg", Buffer.from("star")]]));
    });
    it("US-025/CA-7 refuses a directory without index.html", () => {
        writeFileSync(join(directory, "main.js"), "code");

        expect(() => readApplicationFiles(directory)).toThrow(REFUSAL);
    });
    it("US-025/CA-7 refuses a directory that does not exist", () => {
        expect(() => readApplicationFiles(join(directory, "none"))).toThrow(REFUSAL);
    });
});
