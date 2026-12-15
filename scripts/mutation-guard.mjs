import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import { SWITCH_OFF } from './switch-off-comment.mjs';
import { createTscReplay, withReplacement } from './tsc-replay.mjs';

// Fails when a production file changed since a base leaves a mutant alive (contract: decision #104 of docs/decisions/DECISIONS.md).
// A mutant the tool calls CompileError counts as killed only when tsc refuses it too (decision #239).

const STRYKER = 'node_modules/@stryker-mutator/core/bin/stryker.js';
const CONFIGURATION = JSON.parse(readFileSync('stryker.config.json', 'utf8'));
const REPORT = CONFIGURATION.jsonReporter.fileName;
const ACCEPTED = new Set(['Killed', 'Timeout', 'CompileError']);
const STATIC_REASON = 'Static mutant (and "ignoreStatic" was enabled)';

function fail(message) {
    console.error(message);
    process.exit(1);
}

function changedProductionFiles(base) {
    const patterns = CONFIGURATION.mutate;
    const included = patterns.filter((pattern) => !pattern.startsWith('!'));
    const excluded = patterns.filter((pattern) => pattern.startsWith('!')).map((pattern) => pattern.slice(1));
    const run = spawnSync('git', ['diff', '-z', '--name-only', '--diff-filter=ACMR', `${base}...HEAD`], { encoding: 'utf8' });
    if (run.status !== 0) fail(`Cannot list the files changed since ${base}:\n${run.stderr}`);
    return run.stdout.split('\0').filter((file) => included.some((glob) => matchesGlob(file, glob)) && !excluded.some((glob) => matchesGlob(file, glob)));
}

function switchedOff(files) {
    return files.flatMap((file) => readFileSync(file, 'utf8').split('\n')
        .flatMap((text, index) => (SWITCH_OFF.test(text) ? [`${file}:${index + 1} switches mutation off`] : [])));
}

function runMutationTool(files) {
    rmSync(REPORT, { force: true });
    const run = spawnSync(process.execPath, [STRYKER, 'run', '--mutate', files.join(',')], { stdio: 'inherit' });
    if (run.status !== 0) fail(`The mutation tool failed (exit ${run.status}).`);
    if (!existsSync(REPORT)) fail('The mutation tool wrote no report.');
    return JSON.parse(readFileSync(REPORT, 'utf8')).files;
}

function describeMutant(file, status, { mutatorName, replacement, location }) {
    return `${file}:${location.start.line} ${status} ${mutatorName} => ${replacement}`;
}

function notKilled(reportFiles) {
    const isAccepted = ({ status, statusReason }) => ACCEPTED.has(status) || (status === 'Ignored' && statusReason === STATIC_REASON);
    return Object.entries(reportFiles).flatMap(([file, { mutants }]) => mutants
        .filter((mutant) => !isAccepted(mutant))
        .map((mutant) => describeMutant(file, mutant.status, mutant)));
}

function compileErrors(reportFiles) {
    return Object.entries(reportFiles).flatMap(([file, { mutants }]) => mutants
        .filter(({ status }) => status === 'CompileError')
        .map((mutant) => ({ file, mutant })));
}

function tscAccepted(reportFiles) {
    const mutants = compileErrors(reportFiles);
    if (mutants.length === 0) return [];
    const replay = createTscReplay();
    const before = replay.errors();
    if (before.length > 0) fail(`tsc reports an error before any mutant is applied, so no compile error can be replayed:\n${before.join('\n')}`);
    const sources = new Map();
    const sourceOf = (file) => sources.get(file) ?? sources.set(file, readFileSync(file, 'utf8')).get(file);
    return mutants
        .filter(({ file, mutant }) => replay.errorsWith(file, withReplacement(sourceOf(file), mutant.location, mutant.replacement)).length === 0)
        .map(({ file, mutant }) => describeMutant(file, 'TscAccepted', mutant));
}

const base = process.argv[2] === '--base' ? process.argv[3] : undefined;
if (base === undefined || base === '') fail('Usage: mutation-guard --base <ref>');

const files = changedProductionFiles(base);
if (files.length === 0) {
    console.log('No production file changed: no mutation to check.');
    process.exit(0);
}

const comments = switchedOff(files);
if (comments.length > 0) fail(comments.join('\n'));

const report = runMutationTool(files);
const refused = [...notKilled(report), ...tscAccepted(report)];
if (refused.length > 0) fail(`${refused.length} mutant(s) not killed in the changed files:\n${refused.join('\n')}`);
console.log('No surviving mutant in the changed files.');
