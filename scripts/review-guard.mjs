// Guard of the automatic review (decision #274): fails when Claude wrote no summary of the reviewed commit, so that a run
// without a review never looks successful. Also names the tools the run was refused, which the action's log hides.
import { lstatSync, readFileSync } from 'node:fs';

const SUMMARY = 'revue-synthese.md';
const HEADING = '## Revue automatique';

function refusals(executionFile) {
    const messages = JSON.parse(readFileSync(executionFile, 'utf8'));
    return messages.flatMap((message) => message.permission_denials ?? []);
}

// A command keeps its first three words only: what follows is free text written by the model, and the log is public.
function nameOf({ tool_name: tool, tool_input: input }) {
    return [tool, ...(input?.command?.split(/\s+/).slice(0, 3) ?? [])].join(' ');
}

function refuse(reason) {
    console.log(`::error::Aucune revue publiée : ${reason}. Une PR qui modifie review.yml n'est pas relue par l'action.`);
    process.exit(1);
}

const { EXECUTION_FILE: executionFile, HEAD_SHA: headSha } = process.env;

if (executionFile) for (const denial of refusals(executionFile)) console.log(`Refus : ${nameOf(denial)}`);

if (!lstatSync(SUMMARY, { throwIfNoEntry: false })?.isFile()) refuse(`${SUMMARY} n'a pas été écrit`);
const summary = readFileSync(SUMMARY, 'utf8');
if (!summary.startsWith(HEADING)) refuse(`${SUMMARY} ne commence pas par « ${HEADING} »`);
if (!summary.includes(headSha.slice(0, 7))) refuse(`${SUMMARY} ne nomme pas le commit relu`);
