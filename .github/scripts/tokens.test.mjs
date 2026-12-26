import assert from 'node:assert/strict';
import test from 'node:test';
import { readWorkflow, workflowText } from './workflow-steps.mjs';

// CI runs a pull request's own code: its scripts, its tests, its build. GitHub hands every job a token, and a checkout leaves
// it in the job's folder, where that code could read it. So each job says what its token may do, which is to read, and only
// a job that itself fetches a commit later on keeps it in the checkout.

const JOBS = readWorkflow(workflowText('ci.yml')).jobs;
const READS = { contents: 'read' };
/** What a job reads from GitHub besides the code, each by the job that needs it. */
const MORE = {
  changes: { actions: 'read', 'pull-requests': 'read' }, 'test-api-suites': { actions: 'read' }, 'browser-inventory': { actions: 'read' }, 'browser-gate': { actions: 'read' },
  'gpu-required': { actions: 'read', statuses: 'read' },
};
const checkouts = (job) => job.steps.filter((step) => /^actions\/checkout@/u.test(step.uses ?? ''));
const fetchesLater = (job) => job.steps.some((step) => /\bgit (?:fetch|pull|push|ls-remote|clone|submodule)\b/u.test(step.run ?? ''));

test('every job of CI that has the code says what its token may do, and that is to read', () => {
  for (const [id, job] of JOBS) {
    // Test adds up what the others said, and has no code.
    if (id === 'test') assert.deepEqual([job.permissions, checkouts(job)], [null, []], id);
    else assert.deepEqual(job.permissions, { ...READS, ...MORE[id] }, id);
  }
});

test('a right that is written twice is refused, as GitHub refuses the whole file for it', () => {
  const text = workflowText('ci.yml'), once = '      contents: read\n';
  assert.ok(text.includes(once));
  assert.throws(() => readWorkflow(text.replace(once, once + once)), /a key stands twice in one block/u);
});

test('a checkout of CI keeps the token only where the job fetches a commit with it', () => {
  const keeps = [];
  for (const [id, job] of JOBS) {
    for (const step of checkouts(job)) {
      if (step.with['persist-credentials'] === 'false') continue;
      assert.equal(fetchesLater(job), true, `${id} fetches nothing: its checkout needs "persist-credentials: false"`);
      keeps.push(id);
    }
  }
  assert.deepEqual(keeps, ['changes', 'survey-tools', 'gpu-scope', 'browser-inventory']);
});
