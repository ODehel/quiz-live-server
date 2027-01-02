import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

// The production pass of knip (`npm run knip:production`) counts a file or an export as used only when production code reaches it:
// a test that alone imports an export no longer keeps it alive. This file proves it on throwaway trees and pins the script and the CI step
// that run it, so that an option removed or changed turns a test red.

const ROOT = resolve(__dirname, '..');

const KNIP = join(ROOT, 'node_modules/knip/bin/knip.js');
const manifest = () => JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
// The configuration is JSONC whose comments each take a line: stripping those lines leaves JSON.
type Configuration = { entry: string[]; project?: string[]; ignoreIssues?: Record<string, string[]> };
const CONFIGURATION = JSON.parse(readFileSync(join(ROOT, 'knip.production.jsonc'), 'utf8').split('\n').filter((line) => !line.trim().startsWith('//')).join('\n')) as Configuration;
const DORMANT = 'src/authentication/admission-policy.ts';

const trees: string[] = [];

afterEach(() => {
    for (const tree of trees.splice(0)) rmSync(tree, { recursive: true, force: true });
});

type Run = { status: number | null; output: string };

// Runs knip with the arguments of an npm script of the repository (`knip` or `knip:production`), in the given directory.
function runScript(script: string, cwd: string): Run {
    const [, ...args] = (manifest().scripts[script] ?? '').split(' ');
    const run = spawnSync(process.execPath, [KNIP, ...args], { cwd, encoding: 'utf8' });
    return { status: run.status, output: run.stdout + run.stderr };
}

// Writes a throwaway tree (with the real tsconfig.json) and runs the npm script in it.
function inTree(script: string, files: Record<string, string>): Run {
    const directory = mkdtempSync(join(tmpdir(), 'knip-'));
    trees.push(directory);
    copyFileSync(join(ROOT, 'tsconfig.json'), join(directory, 'tsconfig.json'));
    for (const [name, text] of Object.entries(files)) {
        mkdirSync(dirname(join(directory, name)), { recursive: true });
        writeFileSync(join(directory, name), text);
    }
    return runScript(script, directory);
}

const START = { start: 'tsx src/index.ts' };

// The production pass on a tree that holds the declared entries (each an empty module), a hub entry that starts with `tsx`, the files the case describes,
// and the real configuration (or the one the case changes). `tsx` is installed there, as a production dependency unless the case says otherwise.
function pass(files: Record<string, string>, changes: Partial<Configuration> = {}): Run {
    const entries = Object.fromEntries(CONFIGURATION.entry.map((entry) => [entry.replace(/!$/, ''), 'export {}\n']));
    return inTree('knip:production', {
        'package.json': JSON.stringify({ name: 'tree', scripts: START, dependencies: { tsx: '*' }, devDependencies: { vitest: '*' } }),
        'node_modules/tsx/package.json': JSON.stringify({ name: 'tsx', version: '1.0.0', bin: 'cli.mjs' }),
        'knip.production.jsonc': JSON.stringify({ ...CONFIGURATION, ...changes }),
        'src/index.ts': "import { used } from './used'\nexport const hub = used\n",
        'src/used.ts': 'export const used = 1\n',
        ...entries,
        ...files
    });
}

// The full pass, as the npm script `knip` runs it, on a tree whose knip.jsonc declares one entry.
function fullPass(files: Record<string, string>): Run {
    return inTree('knip', { 'package.json': JSON.stringify({ name: 'tree' }), 'knip.jsonc': JSON.stringify({ entry: ['src/helper.mjs'] }), ...files });
}

const CI_STEPS = () => readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8').split(/\n\s*- name:/).map((step) => step.split('\n').map((line) => line.trim()).filter((line) => line !== ''));

describe('where the production pass runs', () => {
    it('is the npm script `knip:production`, next to `knip`, which turns a stale entry of knip.jsonc into a failure', () => {
        const { scripts } = manifest();
        expect([scripts.knip, scripts['knip:production']]).toEqual(['knip --treat-config-hints-as-errors', 'knip --production --config knip.production.jsonc']);
    });

    it('is a CI step that runs only that script, right after the pass over everything', () => {
        const steps = CI_STEPS();
        const positionOf = (script: string) => steps.findIndex((lines) => lines.includes(`run: npm run ${script}`));
        expect(steps[positionOf('knip:production')]).toHaveLength(2);
        expect(positionOf('knip:production')).toBe(positionOf('knip') + 1);
    });
});

const TESTED_ONLY = "import { onlyTested } from './lib'\nexport const used = onlyTested\n";

describe('production code that only its tests use', () => {
    it('passes on a tree where production reaches every export it declares', () => {
        const run = pass({});
        expect([run.status, run.output]).toEqual([0, '']);
    });

    it('fails on an export that only a test imports, and names it', () => {
        const run = pass({ 'src/lib.ts': 'export const onlyTested = 1\nexport const kept = 2\n', 'src/lib.test.ts': TESTED_ONLY, 'src/index.ts': "import { kept } from './lib'\nexport const hub = kept\n" });
        expect(run.status).toBe(1);
        expect(run.output).toContain('Unused exports (1)');
        expect(run.output).toMatch(/onlyTested\s+src\/lib\.ts/);
    });

    it('fails on a file that only a test imports', () => {
        const run = pass({ 'src/lib.ts': 'export const onlyTested = 1\n', 'src/lib.test.ts': TESTED_ONLY });
        expect([run.status, run.output]).toEqual([1, expect.stringContaining('src/lib.ts')]);
    });
});

describe('the files the configuration declares', () => {
    it.each(CONFIGURATION.entry.map((entry) => entry.replace(/!$/, '')))('fails when %s is no longer an entry', (entry) => {
        const run = pass({}, { entry: CONFIGURATION.entry.filter((declared) => declared !== `${entry}!`) });
        expect([run.status, run.output]).toEqual([1, expect.stringContaining(entry)]);
    });

    it('fails when `tsx`, which the start script runs, is only a devDependency: `npm ci --omit=dev` would not install it', () => {
        const run = pass({ 'package.json': JSON.stringify({ name: 'tree', scripts: START, devDependencies: { tsx: '*', vitest: '*' } }) });
        expect([run.status, run.output]).toEqual([1, expect.stringContaining('tsx')]);
    });

    it('lets the files of src/test-support and docs/specs/scripts alone, which only tests and shell scripts run', () => {
        const run = pass({ 'src/test-support/helper.mjs': 'export const help = 1\n', 'src/test-support/helper.ts': 'export const help = 1\n', 'docs/specs/scripts/generate.mjs': 'export const generate = 1\n' });
        expect([run.status, run.output]).toEqual([0, '']);
    });

    it('fails on a `.ts` helper of src/test-support once the exclusion of that folder is removed', () => {
        const run = pass({ 'src/test-support/helper.ts': 'export const help = 1\n' }, { project: ['src/**/*.ts!', 'scripts/**/*.mjs!'] });
        expect([run.status, run.output]).toEqual([1, expect.stringContaining('src/test-support/helper.ts')]);
    });

    it('fails on those files once the project is no longer explicit', () => {
        const run = pass({ 'src/test-support/helper.mjs': 'export const help = 1\n' }, { project: undefined });
        expect([run.status, run.output]).toEqual([1, expect.stringContaining('src/test-support/helper.mjs')]);
    });
});

describe('the dormant admission policy', () => {
    const POLICY = { [DORMANT]: 'export class AdmissionPolicy {}\n', 'src/authentication/admission-policy.test.ts': "import { AdmissionPolicy } from './admission-policy'\nnew AdmissionPolicy()\n" };

    it('is set aside while only its test uses it', () => {
        const run = pass(POLICY);
        expect([run.status, run.output]).toEqual([0, '']);
    });

    it('fails once it is no longer set aside', () => {
        const run = pass(POLICY, { ignoreIssues: {} });
        expect([run.status, run.output]).toEqual([1, expect.stringContaining(DORMANT)]);
    });

    it('does not set aside another dormant file', () => {
        const run = pass({ 'src/other.ts': 'export class Other {}\n', 'src/other.test.ts': "import { Other } from './other'\nnew Other()\n" });
        expect([run.status, run.output]).toEqual([1, expect.stringContaining('src/other.ts')]);
    });
});

describe('an entry of knip.jsonc that no file matches', () => {
    it('passes while the file exists', () => {
        const run = fullPass({ 'src/helper.mjs': 'export {}\n' });
        expect([run.status, run.output]).toEqual([0, '']);
    });

    it('fails the full pass, as a configuration hint, once the file is gone', () => {
        const run = fullPass({});
        expect([run.status, run.output]).toEqual([1, expect.stringContaining('src/helper.mjs')]);
    });
});

// The options that would hide a finding instead of fixing it are not in this list, so a case adds one only by a design decision (CLAUDE.md).
describe('the options of knip.production.jsonc', () => {
    it('hold only the keys the guard allows', () => {
        expect(Object.keys(CONFIGURATION).sort()).toEqual(['$schema', 'entry', 'ignoreIssues', 'project']);
    });

    it('set aside only the dormant admission policy, and only as an unused file', () => {
        expect(CONFIGURATION.ignoreIssues).toEqual({ [DORMANT]: ['files'] });
    });
});

// The packages that the production `.ts` files of src (not the tests, nor src/test-support) import: relative paths and Node's own modules (`node:fs`, `os`) are left out, a scoped package keeps its scope.
function packagesImportedByProduction(): string[] {
    const files = (directory: string): string[] =>
        readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
            const path = join(directory, entry.name);
            if (entry.isDirectory()) return entry.name === 'test-support' ? [] : files(path);
            return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
        });
    const specifiers = files(join(ROOT, 'src')).flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/^import\s+(?:[^;'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm)].map((match) => match[1] as string));
    const names = specifiers.filter((specifier) => !specifier.startsWith('.') && !builtinModules.includes(specifier.replace(/^node:/, ''))).map((specifier) => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/'));
    return [...new Set(names)].sort();
}

describe('this repository', () => {
    it('has no production code that only its tests use: the production pass passes in its root', () => {
        const run = runScript('knip:production', ROOT);
        expect([run.status, run.output]).toEqual([0, '']);
    });

    it('declares every package its production code imports in `dependencies`, which `npm ci --omit=dev` installs', () => {
        const declared = Object.keys((JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }).dependencies);
        expect(packagesImportedByProduction().filter((name) => !declared.includes(name))).toEqual([]);
    });
});
