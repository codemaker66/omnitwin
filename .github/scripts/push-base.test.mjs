import assert from 'node:assert/strict';
import test from 'node:test';
import { canRunSteps, readWorkflow, runStep, workflowText } from './workflow-steps.mjs';

// What a push is compared with, when CI decides whether the graphics card and the survey tools' tests have to run: the last
// commit before it whose run was green. .github/gpu/last-green.mjs finds it, and its own test holds how. Here: that the
// first job of the run asks once, and that every job that needs the answer takes that one.

const JOBS = readWorkflow(workflowText('ci.yml')).jobs;
const COMMIT = 'c'.repeat(40);

test('one commit is chosen by the first job of the run, and every job that compares a push takes that one', () => {
  const takes = [...JOBS].flatMap(([id, job]) => job.steps.filter((step) => step.env.LAST_GREEN !== undefined).map((step) => [id, step.env.LAST_GREEN]));
  const chosen = '${{ needs.changes.outputs.last_green }}';
  assert.deepEqual(takes, [['survey-tools', chosen], ['gpu-scope', chosen], ['browser-inventory', chosen]]);
  assert.equal(JOBS.get('changes').outputs.last_green, '${{ steps.last-green.outputs.commit }}');
  // The head before the push is what it used to be: its own run may have been cancelled by this very push, or have failed.
  assert.doesNotMatch(workflowText('ci.yml'), /github\.event\.before\b/u);
  // It is chosen once. The release gate's own look asks whether that choice was right, and chooses none itself.
  const asks = [...JOBS].flatMap(([id, job]) => job.steps.flatMap((step) => [...(step.run ?? '').matchAll(/last-green\.mjs (--\w+)/gu)].map(([, how]) => [id, how])));
  assert.deepEqual(asks, [['changes', '--choose'], ['browser-inventory', '--confirm']]);
});

test('whatever goes wrong while the commit is looked for, the run goes on with none, so that everything is asked for', (t) => {
  if (!canRunSteps(t)) return;
  const step = JOBS.get('changes').step('Which commit before this push was the last one whose run was green?');
  const answer = (script) => { const { status, outputs } = runStep(step, { files: script === null ? {} : { '.github/gpu/last-green.mjs': script } }); return { status, commit: outputs.commit }; };
  assert.deepEqual(answer(`if (process.argv[2] === '--choose') process.stdout.write('${COMMIT}\\n');`), { status: 0, commit: COMMIT });
  // It found none, it failed after it had said something, and it is not there at all.
  for (const bad of ["process.stdout.write('\\n');", `process.stdout.write('${COMMIT}\\n'); process.exitCode = 1;`, null]) assert.deepEqual(answer(bad), { status: 0, commit: '' }, String(bad));
});
