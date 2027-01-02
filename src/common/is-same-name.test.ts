import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, it } from "vitest";

// La locale d'un processus se fixe à son lancement : un processus neuf, sous une locale turque où « i » et « I » sont deux lettres.
// Non vérifié sous Windows, où LC_ALL peut être sans effet : la CI (Linux) fait foi.
it("US-004/CA-4, US-005/CA-5, US-008/CA-4 - should ignore the case of the names on a hub whose system is in Turkish", () => {
    const rule = join(__dirname, "is-same-name.ts");
    const script = `console.log(require(${JSON.stringify(rule)}).isSameName("Histoire", "HISTOIRE"))`;
    const output = execFileSync(process.execPath, ["--require", "tsx/cjs", "-e", script], { encoding: "utf8", env: { ...process.env, LC_ALL: "tr_TR.UTF-8" } });
    expect(output.trim()).toBe("true");
});
