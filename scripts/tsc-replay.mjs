import { dirname, resolve } from 'node:path';
import ts from 'typescript';

// Replays a mutant under tsc (decision #239 of docs/decisions/DECISIONS.md): the source text of one file is replaced in memory, never on disk,
// and the whole program of tsconfig.json is checked again, as Stryker's own checker counts an error in any file.

const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/g;

// Stryker's positions: line and column count from 1, the end is exclusive.
function offsetOf(text, { line, column }) {
    const starts = [0, ...Array.from(text.matchAll(LINE_BREAK), (match) => match.index + match[0].length)];
    return starts[line - 1] + column - 1;
}

export function withReplacement(text, { start, end }, replacement) {
    return text.slice(0, offsetOf(text, start)) + replacement + text.slice(offsetOf(text, end));
}

function toPosix(path) {
    return path.replaceAll('\\', '/');
}

function parsedConfiguration(tsconfig) {
    const configuration = ts.readConfigFile(tsconfig, ts.sys.readFile);
    return ts.parseJsonConfigFileContent(configuration.config, ts.sys, dirname(resolve(tsconfig)));
}

function serviceHost({ options, fileNames }, overrides, versions) {
    return {
        getCompilationSettings: () => options,
        getScriptFileNames: () => fileNames,
        getScriptVersion: (file) => String(versions.get(file) ?? 0),
        getScriptSnapshot: (file) => {
            const text = overrides.get(file) ?? ts.sys.readFile(file);
            return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
        },
        getCurrentDirectory: () => process.cwd(),
        getDefaultLibFileName: ts.getDefaultLibFilePath,
        fileExists: ts.sys.fileExists,
        readFile: ts.sys.readFile,
        readDirectory: ts.sys.readDirectory,
        directoryExists: ts.sys.directoryExists,
        getDirectories: ts.sys.getDirectories
    };
}

// The program of the tsconfig, kept between checks so that each one only parses the file it changes.
export function createTscReplay(tsconfig = 'tsconfig.json') {
    const overrides = new Map();
    const versions = new Map();
    let counter = 0;
    const service = ts.createLanguageService(serviceHost(parsedConfiguration(tsconfig), overrides, versions));
    const messages = (diagnostics) => diagnostics.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
    const errorsOfProgram = () => messages(ts.getPreEmitDiagnostics(service.getProgram()));
    // The file that changed is the likeliest to fail: checking it alone settles most mutants. A mutant it passes is checked in every file.
    const errorsOfFileFirst = (key) => {
        const program = service.getProgram();
        const file = program.getSourceFile(key);
        const own = messages([...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)]);
        return own.length > 0 ? own : errorsOfProgram();
    };
    const setText = (file, text) => {
        if (text === undefined) overrides.delete(file);
        else overrides.set(file, text);
        versions.set(file, ++counter);
    };
    return {
        // The errors of the program as it is on disk.
        errors: errorsOfProgram,
        // The errors of the program when `file` holds `text` instead.
        errorsWith(file, text) {
            const key = toPosix(resolve(file));
            setText(key, text);
            try {
                return errorsOfFileFirst(key);
            } finally {
                setText(key, undefined);
            }
        }
    };
}
