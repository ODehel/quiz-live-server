import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

// The errors that every resource raises alike are written once, in common/, so that a refusal table of one feature
// answers the error that a service of another feature raises (a spec test: it names the single place of each class).

const SOURCES = resolve(__dirname, '..');

function productionFiles(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) return productionFiles(path);
        return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
    });
}

const declarationsOf = (name: string): string[] =>
    productionFiles(SOURCES)
        .filter((path) => new RegExp(`class ${name}\\b`).test(readFileSync(path, 'utf8')))
        .map((path) => relative(SOURCES, path).split('\\').join('/'));

describe('shared errors', () => {
    it.each([
        ['ValidationError', 'common/validation-error.ts'],
        ['InvalidUuidError', 'common/invalid-uuid-error.ts'],
        ['ConflictError', 'common/conflict-error.ts'],
    ])('declares %s once, in %s', (name, file) => {
        expect(declarationsOf(name)).toEqual([file]);
    });
});
