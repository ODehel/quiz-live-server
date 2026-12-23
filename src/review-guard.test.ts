import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// The guard of the automatic review (`.github/workflows/review.yml`, decision #274): the job publishes the summary Claude wrote,
// and fails when there is none. The script is run here on throwaway folders; the wiring is read from the workflow file.

const ROOT = resolve(__dirname, '..');
const GUARD = join(ROOT, 'scripts/review-guard.mjs');
const HEAD_SHA = '032f3afb99a6607aeb8453364c8b9887c05b068d';
const REVIEW = `## Revue automatique (grille Buzz'O'Live)\nSHA relu : ${HEAD_SHA}\n`;

let folder: string;

beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'review-guard-'));
});

afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
});

function guard(executionFile = ''): { status: number | null; output: string } {
    const run = spawnSync(process.execPath, [GUARD], { cwd: folder, encoding: 'utf8', env: { ...process.env, HEAD_SHA, EXECUTION_FILE: executionFile } });
    return { status: run.status, output: run.stdout + run.stderr };
}

describe('review guard', () => {
    it('lets a summary of the reviewed commit be published', () => {
        writeFileSync(join(folder, 'revue-synthese.md'), REVIEW);

        expect(guard().status).toBe(0);
    });

    it.each([
        ['is empty', ''],
        ['does not open with the review heading', `Voici la revue.\n${REVIEW}`],
        ['names another commit', REVIEW.replace(HEAD_SHA, 'a176299d0f1afc1e90dda55783a8820a67faf1a0')]
    ])('fails when the summary %s', (_name, content) => {
        writeFileSync(join(folder, 'revue-synthese.md'), content);

        const run = guard();

        expect(run.status).toBe(1);
        expect(run.output).toContain('::error::');
    });

    it('fails when no summary was written', () => {
        const run = guard();

        expect(run.status).toBe(1);
        expect(run.output).toContain('::error::');
    });

    it('fails when the summary is not a regular file', () => {
        mkdirSync(join(folder, 'revue-synthese.md'));

        const run = guard();

        expect(run.status).toBe(1);
        expect(run.output).toContain('::error::');
    });

    it('names the refused tools, with no more than the first words of a command', () => {
        const executionFile = join(folder, 'execution.json');
        writeFileSync(executionFile, JSON.stringify([{ type: 'result', permission_denials: [
            { tool_name: 'Bash', tool_input: { command: 'gh pr comment 431\n--body "secret"' } },
            { tool_name: 'Write', tool_input: { file_path: '/tmp/a.md', content: 'secret' } }
        ] }]));

        const { output } = guard(executionFile);

        expect(output).toContain('Refus : Bash gh pr comment\n');
        expect(output).toContain('Refus : Write\n');
        expect(output).not.toContain('secret');
    });
});

describe('review workflow', () => {
    const workflow = () => readFileSync(join(ROOT, '.github/workflows/review.yml'), 'utf8');
    const steps = () => workflow().split(/\n\s*- name:/).slice(1).map((step) => step.split('\n').map((line) => line.trim()).filter((line) => line !== ''));

    it('removes any summary of the branch before the review, then guards and publishes it', () => {
        const [, clear, review, publish] = steps();

        expect(clear).toContain('run: rm -rf revue-synthese.md');
        expect(review).toContain('id: review');
        expect(publish).toEqual(expect.arrayContaining([
            'EXECUTION_FILE: ${{ steps.review.outputs.execution_file }}',
            'HEAD_SHA: ${{ github.event.pull_request.head.sha }}',
            'node scripts/review-guard.mjs',
            'gh pr comment "$PR_NUMBER" --body-file revue-synthese.md'
        ]));
        expect(publish?.join('\n')).not.toMatch(/continue-on-error|^if:|\|\| /m);
    });

    it('lets Claude write the summary file only, and post nothing through the shell', () => {
        const allowed = /--allowedTools "([^"]*)"/.exec(workflow())?.[1]?.split(',') ?? [];

        expect(allowed).toContain('Edit(/revue-synthese.md)');
        expect(allowed.filter((tool) => /^(Edit|Write)\b|gh pr comment/.test(tool))).toEqual(['Edit(/revue-synthese.md)']);
    });
});
