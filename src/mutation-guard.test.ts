import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { dirname, join, matchesGlob, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// The mutation guard (`npm run mutation:changed`) is proved here on throwaway git repositories: each one holds the real
// configuration file and a fake Stryker that writes the report the case describes. The guard then reads the
// files the branch changed against its base, and a surviving mutant, a mutant without coverage or a comment that switches
// mutation off in one of them must fail the command. A mutant the tool calls a compile error counts as killed only when tsc
// refuses it too (decision #239): the guard replays it, in memory, on the real source of the throwaway repository.

const ROOT = resolve(__dirname, '..');
const SCRIPT = join(ROOT, 'scripts/mutation-guard.mjs');

const repositories: string[] = [];

afterEach(() => {
    for (const repository of repositories.splice(0)) rmSync(repository, { recursive: true, force: true });
});

function git(repository: string, ...args: string[]): string {
    return execFileSync('git', args, { cwd: repository, encoding: 'utf8' });
}

function write(repository: string, files: Record<string, string | null>): void {
    for (const [path, content] of Object.entries(files)) {
        if (content === null) rmSync(join(repository, path));
        else {
            mkdirSync(dirname(join(repository, path)), { recursive: true });
            writeFileSync(join(repository, path), content);
        }
    }
}

function commit(repository: string, files: Record<string, string | null>): void {
    write(repository, files);
    git(repository, 'add', '--all', '--', ...Object.keys(files));
    git(repository, '-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'change');
}

const FAKE_STRYKER = `
const { existsSync, readFileSync, mkdirSync, writeFileSync } = require('node:fs');
writeFileSync('stryker-arguments.json', JSON.stringify(process.argv.slice(2)));
const script = JSON.parse(readFileSync('fake-stryker.json', 'utf8'));
if (script.report !== null) {
    mkdirSync('reports/mutation', { recursive: true });
    writeFileSync('reports/mutation/mutation.json', JSON.stringify(script.report));
}
process.exit(script.exit);
`;

interface Span { start: { line: number; column: number }; end: { line: number; column: number } }
interface FakeMutant { mutatorName: string; status: string; replacement: string; line: number; statusReason?: string; span?: Span }

function reportOf(mutants: Record<string, FakeMutant[]>): unknown {
    const files = Object.fromEntries(Object.entries(mutants).map(([path, list]) => [path, {
        language: 'typescript',
        mutants: list.map(({ line, span, ...rest }, index) => ({ id: String(index), ...rest, location: span ?? { start: { line, column: 1 }, end: { line, column: 2 } } }))
    }]));
    return { schemaVersion: '1.0', files };
}

const KILLED: FakeMutant = { mutatorName: 'StringLiteral', status: 'Killed', replacement: '""', line: 1 };

interface Branch { base: Record<string, string>; changes: Record<string, string | null>; report?: unknown; strykerExit?: number }

function branchOf({ base, changes, report = null, strykerExit = 0 }: Branch): string {
    const repository = mkdtempSync(join(tmpdir(), 'mutation-guard-'));
    repositories.push(repository);
    git(repository, 'init', '-q', '-b', 'main');
    copyFileSync(join(ROOT, 'stryker.config.json'), join(repository, 'stryker.config.json'));
    copyFileSync(join(ROOT, 'tsconfig.json'), join(repository, 'tsconfig.json'));
    write(repository, {
        'node_modules/@stryker-mutator/core/bin/stryker.js': FAKE_STRYKER,
        'fake-stryker.json': JSON.stringify({ report, exit: strykerExit })
    });
    commit(repository, base);
    git(repository, 'checkout', '-q', '-b', 'session');
    commit(repository, changes);
    return repository;
}

function guard(repository: string, ...args: string[]): { status: number | null; output: string } {
    const run = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: repository, encoding: 'utf8' });
    return { status: run.status, output: run.stdout + run.stderr };
}

function strykerArguments(repository: string): string[] | null {
    const path = join(repository, 'stryker-arguments.json');
    return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as string[]) : null;
}

const SOURCE = 'export const value = 1\n';

const NOT_MUTATED: [string, string][] = [
    ['a test', 'src/themes/a.test.ts'],
    ['an interface', 'src/themes/a.interface.ts'],
    ['a file of src/test-support', 'src/test-support/helper.mjs'],
    ['the composition entry point, whose tests start child processes', 'src/index.ts'],
    ['the seed entry point, whose tests start child processes', 'src/seed.ts'],
    ['a document', 'docs/decisions/DECISIONS.md']
];

describe('which files the branch changed', () => {
    it.each(NOT_MUTATED)('does not run the mutation tool when the branch changes only %s', (_name, path) => {
        const repository = branchOf({ base: { [path]: SOURCE }, changes: { [path]: SOURCE + '// changed\n' } });
        const run = guard(repository, '--base', 'main');
        expect([run.status, strykerArguments(repository)]).toEqual([0, null]);
        expect(run.output).toContain('No production file changed');
    });
});

describe('which files the branch changed, whatever their name', () => {
    it.each(['é', 'a b', 'ça va'])('reads the comments of a changed production file named %s', (name) => {
        const path = `src/themes/${name}.ts`;
        const repository = branchOf({ base: { [path]: SOURCE }, changes: { [path]: `${SOURCE}// Stryker disable all\n` }, report: null });
        const run = guard(repository, '--base', 'main');
        expect([run.status, strykerArguments(repository)]).toEqual([1, null]);
        expect(run.output).toContain(`${path}:2 switches mutation off`);
    });
});

describe('what the mutation tool is asked to mutate', () => {
    it('is the production files the branch changed, and only them', () => {
        const repository = branchOf({
            base: { 'src/themes/a.ts': SOURCE, 'src/questions/b.ts': SOURCE, 'src/common/untouched.ts': SOURCE },
            changes: { 'src/themes/a.ts': SOURCE + '// changed\n', 'src/questions/b.ts': SOURCE + '// changed\n', 'src/questions/b.test.ts': SOURCE },
            report: reportOf({ 'src/themes/a.ts': [KILLED], 'src/questions/b.ts': [KILLED] })
        });
        const run = guard(repository, '--base', 'main');
        expect([run.status, strykerArguments(repository)]).toEqual([0, ['run', '--mutate', 'src/questions/b.ts,src/themes/a.ts']]);
        expect(run.output).toContain('No surviving mutant');
    });

    it('includes a production file the branch added', () => {
        const repository = branchOf({
            base: { 'src/themes/a.ts': SOURCE },
            changes: { 'src/themes/new.ts': SOURCE },
            report: reportOf({ 'src/themes/new.ts': [KILLED] })
        });
        guard(repository, '--base', 'main');
        expect(strykerArguments(repository)).toEqual(['run', '--mutate', 'src/themes/new.ts']);
    });

    it('includes a production file the branch renamed, under its new name', () => {
        const repository = branchOf({
            base: { 'src/themes/old.ts': SOURCE.repeat(5) },
            changes: { 'src/themes/old.ts': null, 'src/themes/renamed.ts': SOURCE.repeat(5) },
            report: reportOf({ 'src/themes/renamed.ts': [KILLED] })
        });
        guard(repository, '--base', 'main');
        expect(strykerArguments(repository)).toEqual(['run', '--mutate', 'src/themes/renamed.ts']);
    });

    it('includes the files of every commit since the base, not only the last one', () => {
        const repository = branchOf({
            base: { 'src/themes/a.ts': SOURCE, 'src/themes/b.ts': SOURCE },
            changes: { 'src/themes/a.ts': SOURCE + '// first\n' },
            report: reportOf({ 'src/themes/a.ts': [KILLED], 'src/themes/b.ts': [KILLED] })
        });
        commit(repository, { 'src/themes/b.ts': SOURCE + '// second\n' });
        guard(repository, '--base', 'main');
        expect(strykerArguments(repository)).toEqual(['run', '--mutate', 'src/themes/a.ts,src/themes/b.ts']);
    });

    it('leaves out a file that only the base changed after the branch left it', () => {
        const repository = branchOf({
            base: { 'src/themes/a.ts': SOURCE, 'src/themes/moved-on.ts': SOURCE },
            changes: { 'src/themes/a.ts': SOURCE + '// changed\n' },
            report: reportOf({ 'src/themes/a.ts': [KILLED] })
        });
        git(repository, 'checkout', '-q', 'main');
        commit(repository, { 'src/themes/moved-on.ts': SOURCE + '// changed on the base\n' });
        git(repository, 'checkout', '-q', 'session');
        guard(repository, '--base', 'main');
        expect(strykerArguments(repository)).toEqual(['run', '--mutate', 'src/themes/a.ts']);
    });

    it('leaves out a production file the branch deleted', () => {
        const repository = branchOf({
            base: { 'src/themes/a.ts': SOURCE, 'src/themes/gone.ts': SOURCE },
            changes: { 'src/themes/a.ts': SOURCE + '// changed\n', 'src/themes/gone.ts': null },
            report: reportOf({ 'src/themes/a.ts': [KILLED] })
        });
        guard(repository, '--base', 'main');
        expect(strykerArguments(repository)).toEqual(['run', '--mutate', 'src/themes/a.ts']);
    });
});

const STATIC = 'Static mutant (and "ignoreStatic" was enabled)';

function branchWithMutants(mutants: FakeMutant[]): string {
    return branchOf({
        base: { 'src/themes/a.ts': SOURCE },
        changes: { 'src/themes/a.ts': SOURCE + '// changed\n' },
        report: reportOf({ 'src/themes/a.ts': [KILLED, ...mutants] })
    });
}

describe('which mutants fail the command', () => {
    it.each([
        ['survives', 'Survived'],
        ['is covered by no test', 'NoCoverage'],
        ['fails at run time', 'RuntimeError'],
        ['has a status the guard does not know', 'Pending']
    ])('fails when a mutant %s, and names it', (_name, status) => {
        const run = guard(branchWithMutants([{ mutatorName: 'EqualityOperator', status, replacement: 'a >= b', line: 7 }]), '--base', 'main');
        expect(run.status).toBe(1);
        expect(run.output).toContain(`src/themes/a.ts:7 ${status} EqualityOperator => a >= b`);
    });

    it.each([
        ['is killed', { status: 'Killed' }],
        ['times out, which counts as killed', { status: 'Timeout' }],
        ['is static and the tool was asked to ignore the static ones', { status: 'Ignored', statusReason: STATIC }]
    ])('does not fail when a mutant %s', (_name, mutant) => {
        const run = guard(branchWithMutants([{ mutatorName: 'EqualityOperator', replacement: 'a >= b', line: 7, ...mutant }]), '--base', 'main');
        expect([run.status, run.output.includes('No surviving mutant')]).toEqual([0, true]);
    });

    it('fails when a mutant is ignored for any reason but being static', () => {
        const run = guard(branchWithMutants([{ mutatorName: 'EqualityOperator', status: 'Ignored', statusReason: 'Disabled by a comment', replacement: 'a >= b', line: 7 }]), '--base', 'main');
        expect(run.status).toBe(1);
        expect(run.output).toContain('src/themes/a.ts:7 Ignored EqualityOperator => a >= b');
    });

    it('lists every mutant that survives, in every changed file', () => {
        const repository = branchOf({
            base: { 'src/themes/a.ts': SOURCE, 'src/questions/b.ts': SOURCE },
            changes: { 'src/themes/a.ts': SOURCE + '// changed\n', 'src/questions/b.ts': SOURCE + '// changed\n' },
            report: reportOf({
                'src/themes/a.ts': [{ ...KILLED, status: 'Survived', line: 3 }],
                'src/questions/b.ts': [KILLED, { ...KILLED, status: 'NoCoverage', line: 5 }]
            })
        });
        const run = guard(repository, '--base', 'main');
        expect(run.output).toContain('src/themes/a.ts:3 Survived');
        expect(run.output).toContain('src/questions/b.ts:5 NoCoverage');
        expect(run.output).not.toContain('No surviving mutant');
    });
});

// Stryker's positions: line and column count from 1, the end is exclusive.
function spanOf(source: string, snippet: string): Span {
    const positionOf = (index: number) => {
        const lines = source.slice(0, index).split(/\r\n|[\n\r\u2028\u2029]/);
        return { line: lines.length, column: (lines.at(-1) ?? '').length + 1 };
    };
    const offset = source.indexOf(snippet);
    return { start: positionOf(offset), end: positionOf(offset + snippet.length) };
}

function compileError(source: string, snippet: string, replacement: string): FakeMutant {
    const span = spanOf(source, snippet);
    return { mutatorName: 'ConditionalExpression', status: 'CompileError', replacement, line: span.start.line, span };
}

const LABEL = 'export function label(value: string): string {\n    return value.length > 0 ? value : "none";\n}\n';
const LIMIT = 'export const LIMIT = 1;\n';
const NEXT = "import { LIMIT } from './a.js';\nexport const next: number = LIMIT + 1;\n";

function branchWithCompileErrors(source: string, mutants: FakeMutant[], others: Record<string, string> = {}): string {
    return branchOf({
        base: { 'src/themes/a.ts': source + '// base\n', ...others },
        changes: { 'src/themes/a.ts': source },
        report: reportOf({ 'src/themes/a.ts': [KILLED, ...mutants] })
    });
}

// The content and the modification time of every file, but the ones the guard always creates (the report and the arguments of the fake tool) and the git directory.
function snapshotOf(directory: string): Record<string, string> {
    const files = readdirSync(directory, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    const kept = files.map((entry) => join(entry.parentPath, entry.name)).filter((path) => !/^(\.git|reports)\//.test(path.slice(directory.length + 1)) && !path.endsWith('stryker-arguments.json'));
    return Object.fromEntries(kept.map((path) => [path, `${statSync(path).mtimeMs}:${readFileSync(path, 'utf8')}`]));
}

describe('a mutant the mutation tool calls a compile error', () => {
    it.each([
        ['a value of the wrong type', compileError(LABEL, '"none"', '1')],
        ['a body that no longer returns, over several lines', compileError(LABEL, '{\n    return value.length > 0 ? value : "none";\n}', '{}')]
    ])('counts as killed when tsc refuses it too: %s', (_name, mutant) => {
        const run = guard(branchWithCompileErrors(LABEL, [mutant]), '--base', 'main');
        expect([run.status, run.output.includes('No surviving mutant')]).toEqual([0, true]);
    });

    it('counts as killed when tsc refuses it in another file than the mutated one', () => {
        const run = guard(branchWithCompileErrors(LIMIT, [compileError(LIMIT, '1', '"x"')], { 'src/themes/b.ts': NEXT }), '--base', 'main');
        expect(run.status).toBe(0);
    });

    it('survives when tsc accepts it, and is named TscAccepted like any other survivor', () => {
        const run = guard(branchWithCompileErrors(LABEL, [compileError(LABEL, 'value.length > 0', 'true')]), '--base', 'main');
        expect(run.status).toBe(1);
        expect(run.output).toContain('1 mutant(s) not killed in the changed files:\nsrc/themes/a.ts:2 TscAccepted ConditionalExpression => true');
    });

    it('names only the mutants tsc accepts when the tool reports others that it refuses', () => {
        const run = guard(branchWithCompileErrors(LABEL, [compileError(LABEL, '"none"', '1'), compileError(LABEL, 'value.length > 0', 'true'), compileError(LABEL, 'value.length', '""')]), '--base', 'main');
        expect(run.output).toContain('1 mutant(s) not killed');
        expect(run.output).toContain('src/themes/a.ts:2 TscAccepted ConditionalExpression => true');
    });

    it('reports the mutants tsc accepts together with the other survivors', () => {
        const survivor: FakeMutant = { mutatorName: 'EqualityOperator', status: 'Survived', replacement: 'a >= b', line: 3 };
        const run = guard(branchWithCompileErrors(LABEL, [survivor, compileError(LABEL, 'value.length > 0', 'true')]), '--base', 'main');
        expect(run.output).toContain('2 mutant(s) not killed');
        expect(run.output).toContain('src/themes/a.ts:3 Survived EqualityOperator => a >= b');
        expect(run.output).toContain('src/themes/a.ts:2 TscAccepted ConditionalExpression => true');
    });

    it.each([
        ['CRLF', '\r\n'],
        ['CR alone', '\r'],
        ['LF', '\n'],
        ['U+2028', '\u2028'],
        ['U+2029', '\u2029']
    ])('finds the mutant on the second line of a file whose lines end with %s', (_name, lineBreak) => {
        const source = LABEL.replaceAll('\n', lineBreak);
        const run = guard(branchWithCompileErrors(source, [compileError(source, 'value.length > 0', 'true')]), '--base', 'main');
        expect(run.output).toContain('1 mutant(s) not killed in the changed files:\nsrc/themes/a.ts:2 TscAccepted ConditionalExpression => true');
    });

    it('finds the mutant after characters that take two UTF-16 units, on its line and on the lines before', () => {
        const source = 'export const smile = "\u{1F600}";\nexport const label = "\u00E9\u{1F600}"; export const next: number = 1;\n';
        const run = guard(branchWithCompileErrors(source, [compileError(source, '1', '2')]), '--base', 'main');
        expect(run.output).toContain('src/themes/a.ts:2 TscAccepted ConditionalExpression => 2');
    });

    it('replaces up to the end of the range, which is exclusive: the character after it stays', () => {
        const source = 'export const x: number = (1);\n';
        expect(guard(branchWithCompileErrors(source, [compileError(source, '1', '2)')]), '--base', 'main').status).toBe(0);
        const run = guard(branchWithCompileErrors(source, [compileError(source, '1', '2')]), '--base', 'main');
        expect(run.output).toContain('src/themes/a.ts:1 TscAccepted ConditionalExpression => 2');
    });

    it('does not keep the mutant of one file when it replays the next one', () => {
        const repository = branchOf({
            base: { 'src/themes/a.ts': LABEL + '// base\n', 'src/themes/b.ts': LIMIT + '// base\n' },
            changes: { 'src/themes/a.ts': LABEL, 'src/themes/b.ts': LIMIT },
            report: reportOf({ 'src/themes/a.ts': [KILLED, compileError(LABEL, '"none"', '1')], 'src/themes/b.ts': [KILLED, compileError(LIMIT, '1', '2')] })
        });
        const run = guard(repository, '--base', 'main');
        expect(run.output).toContain('1 mutant(s) not killed in the changed files:\nsrc/themes/b.ts:1 TscAccepted ConditionalExpression => 2');
    });

    it('counts as killed a mutant in a directory other than the first, as tsc refuses it', () => {
        const repository = branchOf({
            base: { 'src/themes/a.ts': LIMIT, 'src/questions/deep/c.ts': LABEL + '// base\n' },
            changes: { 'src/questions/deep/c.ts': LABEL },
            report: reportOf({ 'src/questions/deep/c.ts': [KILLED, compileError(LABEL, '"none"', '1')] })
        });
        expect(guard(repository, '--base', 'main').status).toBe(0);
    });

    it('is conservative with a mutated file that is not in the program of the tsconfig: it counts as TscAccepted, as tsc has nothing to say about it', () => {
        const repository = branchOf({
            base: { 'src/themes/a.ts': LIMIT, 'src/other/c.ts': LABEL + '// base\n' },
            changes: { 'src/other/c.ts': LABEL },
            report: reportOf({ 'src/other/c.ts': [KILLED, compileError(LABEL, '"none"', '1')] })
        });
        write(repository, { 'tsconfig.json': JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext', rootDir: 'src', strict: true, skipLibCheck: true }, include: ['src/themes'] }) });
        const run = guard(repository, '--base', 'main');
        expect([run.status, run.output.includes('src/other/c.ts:2 TscAccepted ConditionalExpression => 1')]).toEqual([1, true]);
    });

    it('is replayed in memory: no file of the repository is written, not even to be restored, and the working tree is the one of the branch', () => {
        const repository = branchWithCompileErrors(LABEL, [compileError(LABEL, 'value.length > 0', 'true'), compileError(LABEL, '"none"', '1')]);
        const before = snapshotOf(repository);
        guard(repository, '--base', 'main');
        expect([snapshotOf(repository), git(repository, 'status', '--porcelain', '--', 'src')]).toEqual([before, '']);
    });

    it('fails, instead of replaying, when tsc already refuses the tree without any mutant', () => {
        const run = guard(branchWithCompileErrors(LABEL, [compileError(LABEL, '"none"', '1')], { 'src/themes/broken.ts': 'export const broken: number = "x";\n' }), '--base', 'main');
        expect(run.status).toBe(1);
        expect(run.output).toContain('tsc reports an error before any mutant is applied');
        expect(run.output).toContain("Type 'string' is not assignable to type 'number'");
    });

    it('is not replayed when the tool reports none, so a tree tsc refuses does not matter then', () => {
        const run = guard(branchWithCompileErrors(LABEL, [], { 'src/themes/broken.ts': 'export const broken: number = "x";\n' }), '--base', 'main');
        expect(run.status).toBe(0);
    });
});

describe('what the guard cannot be talked out of', () => {
    it.each([
        ['a line comment that disables mutation', '// Stryker disable next-line all: equivalent'],
        ['a block comment that disables mutation', '/* Stryker disable all */'],
        ['a comment that restores mutation after a disable', '// Stryker restore all'],
        ['a comment in another case', '// stryker DISABLE-line StringLiteral'],
        ['a comment with the words apart', '//   Stryker    disable   next-line']
    ])('fails on %s in a changed file, without running the mutation tool', (_name, comment) => {
        const repository = branchOf({
            base: { 'src/themes/a.ts': SOURCE },
            changes: { 'src/themes/a.ts': `${SOURCE}${comment}\nexport const other = 2\n` },
            report: reportOf({ 'src/themes/a.ts': [KILLED] })
        });
        const run = guard(repository, '--base', 'main');
        expect([run.status, strykerArguments(repository)]).toEqual([1, null]);
        expect(run.output).toContain('src/themes/a.ts:2 switches mutation off');
    });

    it('does not read the comments of a file the branch does not change', () => {
        const repository = branchOf({
            base: { 'src/themes/a.ts': SOURCE, 'src/themes/old.ts': '// Stryker disable all\n' + SOURCE },
            changes: { 'src/themes/a.ts': SOURCE + '// changed\n' },
            report: reportOf({ 'src/themes/a.ts': [KILLED] })
        });
        expect(guard(repository, '--base', 'main').status).toBe(0);
    });

    it('fails when the mutation tool fails, even if a report says all is well', () => {
        const run = guard(branchOf({
            base: { 'src/themes/a.ts': SOURCE },
            changes: { 'src/themes/a.ts': SOURCE + '// changed\n' },
            report: reportOf({ 'src/themes/a.ts': [KILLED] }),
            strykerExit: 1
        }), '--base', 'main');
        expect(run.status).toBe(1);
        expect(run.output).toContain('The mutation tool failed');
    });

    it('fails when the mutation tool writes no report, and does not trust the one of an earlier run', () => {
        const repository = branchOf({ base: { 'src/themes/a.ts': SOURCE }, changes: { 'src/themes/a.ts': SOURCE + '// changed\n' } });
        write(repository, { 'reports/mutation/mutation.json': JSON.stringify(reportOf({ 'src/themes/a.ts': [KILLED] })) });
        const run = guard(repository, '--base', 'main');
        expect(run.status).toBe(1);
        expect(run.output).toContain('The mutation tool wrote no report');
    });

    it('fails when it is not told what to compare with', () => {
        const run = guard(branchOf({ base: { 'src/themes/a.ts': SOURCE }, changes: { 'src/themes/a.ts': SOURCE + '// changed\n' } }));
        expect(run.status).toBe(1);
        expect(run.output).toContain('Usage: mutation-guard --base <ref>');
    });

    it('fails when it is told an empty base, instead of comparing the branch with nothing', () => {
        const run = guard(branchOf({ base: { 'src/themes/a.ts': SOURCE }, changes: { 'src/themes/a.ts': SOURCE + '// changed\n' } }), '--base', '');
        expect(run.status).toBe(1);
        expect(run.output).toContain('Usage: mutation-guard --base <ref>');
    });

    it('fails when what it is told to compare with does not exist, instead of finding no change', () => {
        const run = guard(branchOf({ base: { 'src/themes/a.ts': SOURCE }, changes: { 'src/themes/a.ts': SOURCE + '// changed\n' } }), '--base', 'origin/nowhere');
        expect(run.status).toBe(1);
        expect(run.output).toContain('Cannot list the files changed since origin/nowhere');
    });
});

const CONFIGURATION = {
    $schema: './node_modules/@stryker-mutator/core/schema/stryker-schema.json',
    testRunner: 'vitest',
    checkers: ['typescript'],
    tsconfigFile: 'tsconfig.json',
    coverageAnalysis: 'perTest',
    ignoreStatic: true,
    mutate: ['src/**/*.ts', '!src/**/*.test.ts', '!src/**/*.interface.ts', '!src/test-support/**', '!src/index.ts', '!src/seed.ts'],
    reporters: ['json', 'clear-text'],
    jsonReporter: { fileName: 'reports/mutation/mutation.json' },
    clearTextReporter: { allowColor: false, logTests: false, reportScoreTable: true, skipFull: true },
    thresholds: { high: 100, low: 100, break: 100 },
    timeoutMS: 30000,
    dryRunTimeoutMinutes: 15,
    concurrency: 2
};

function productionFilesOf(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) return entry.name === 'test-support' ? [] : productionFilesOf(path);
        return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
    });
}

describe('what the guard reads from the repository', () => {
    it('is the configuration of the mutation tool as decided: no threshold lowered, no ignorer, no option added or removed', () => {
        expect(JSON.parse(readFileSync(join(ROOT, 'stryker.config.json'), 'utf8'))).toEqual(CONFIGURATION);
    });

    it('has a case for every pattern that leaves a file out of the mutation', () => {
        const left = CONFIGURATION.mutate.filter((pattern) => pattern.startsWith('!')).map((pattern) => pattern.slice(1));
        const uncovered = left.filter((glob) => !NOT_MUTATED.some(([, path]) => matchesGlob(path, glob)));
        expect([uncovered, left.length]).toEqual([[], 5]);
    });

    it('finds no comment that switches mutation off in the production code', async () => {
        const { SWITCH_OFF } = (await import(pathToFileURL(join(ROOT, 'scripts/switch-off-comment.mjs')).href)) as { SWITCH_OFF: RegExp };
        const comments = productionFilesOf(join(ROOT, 'src')).filter((file) => SWITCH_OFF.test(readFileSync(file, 'utf8')));
        expect(comments).toEqual([]);
    });
});

function stepsOfCi(): string[][] {
    return readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8').split(/\n\s*- name:/).map((step) => step.split('\n').map((line) => line.trim()).filter((line) => line !== ''));
}

const GUARD_STEP = [
    'Surviving mutants in the changed files',
    'env:',
    'BASE_REF: ${{ github.event.pull_request.base.sha || github.event.before }}',
    'run: npm run mutation:changed -- --base "$BASE_REF"'
];

describe('where the guard runs', () => {
    it('is the npm script `mutation:changed`, which runs the script of the repository', () => {
        const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
        expect(manifest.scripts['mutation:changed']).toBe('node scripts/mutation-guard.mjs');
    });

    it('is a step of the CI that runs only that script, with the base of the branch, before the tests', () => {
        const steps = stepsOfCi();
        const position = steps.findIndex((lines) => lines.some((line) => line.startsWith('run: npm run mutation:changed')));
        expect(steps[position]).toEqual(GUARD_STEP);
        expect(steps.filter((lines) => lines.some((line) => line.includes('mutation:changed')))).toHaveLength(1);
        expect(position).toBeLessThan(steps.findIndex((lines) => lines.includes('run: npm run test:coverage')));
    });

    it('is not switched off above the step: the job has no condition and no tolerated failure, and the triggers are the ones decided', () => {
        const lines = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8').split('\n').map((line) => line.trim()).filter((line) => line !== '');
        const between = (from: string, to: string) => lines.slice(lines.indexOf(from) + 1, lines.indexOf(to));
        expect(between('on:', 'jobs:')).toEqual(['push:', 'branches: [main]', 'pull_request:', 'branches: [main]']);
        expect(between('verify:', 'steps:')).toEqual(['runs-on: ubuntu-latest']);
    });

    it('has the whole history of the repository to compare the branch with its base', () => {
        const checkout = stepsOfCi().find((lines) => lines.some((line) => line.startsWith('uses: actions/checkout@')));
        expect(checkout).toContain('fetch-depth: 0');
    });
});
