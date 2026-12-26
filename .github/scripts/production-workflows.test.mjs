import assert from 'node:assert/strict';
import test from 'node:test';
import { canRunSteps, readWorkflow, runStep, workflowNames, workflowText } from './workflow-steps.mjs';

// Two workflows that change the production database: the nightly clean-up and the second pass of the migrations.
// What they do, when and in which order is their owner's to change, so a change of it has to be made here too, on purpose.

const FETCH = ['Checkout', 'Install pnpm', 'Setup Node.js', 'Install dependencies'];
const DATABASE = '${{ secrets.DATABASE_URL }}';

test('the nightly clean-up runs one at a time, waits its turn, and its token only reads', () => {
  const cleanup = readWorkflow(workflowText('cleanup.yml'));
  assert.deepEqual(cleanup.permissions, { contents: 'read' });
  // A pass that is cut off halfway has deleted some of what it was to delete and says nothing of the rest.
  assert.deepEqual(cleanup.concurrency, { group: 'scheduled-cleanup', 'cancel-in-progress': 'false' });
  assert.deepEqual([...cleanup.jobs.keys()], ['cleanup']);
  // Started by hand from another branch it does nothing: that branch's copy of the code is not what may delete.
  assert.deepEqual([cleanup.jobs.get('cleanup').permissions, cleanup.jobs.get('cleanup').condition], [null, "github.ref == 'refs/heads/master'"]);
});

test('the nightly clean-up does what it did, when it did, in the order it did', () => {
  const text = workflowText('cleanup.yml'), job = readWorkflow(text).jobs.get('cleanup');
  assert(text.includes('\non:\n  schedule:\n    - cron: "0 2 * * *"\n  workflow_dispatch:\n\n'));
  assert.deepEqual(job.steps.map((step) => step.name), [...FETCH, 'Run cleanup']);
  const { run, env, condition } = job.step('Run cleanup');
  assert.deepEqual([run, condition], ['pnpm --filter @omnitwin/api cleanup', null]);
  // All six. Without the uploads' bucket, or the first day of the 24-month pass, nothing of theirs is deleted: the log says so and the run is green.
  assert.deepEqual(env, { DATABASE_URL: DATABASE,
    PRIVATE_UPLOADS_R2_ACCOUNT_ID: '${{ secrets.PRIVATE_UPLOADS_R2_ACCOUNT_ID }}', PRIVATE_UPLOADS_R2_ACCESS_KEY_ID: '${{ secrets.PRIVATE_UPLOADS_R2_ACCESS_KEY_ID }}',
    PRIVATE_UPLOADS_R2_SECRET_ACCESS_KEY: '${{ secrets.PRIVATE_UPLOADS_R2_SECRET_ACCESS_KEY }}', PRIVATE_UPLOADS_R2_BUCKET: '${{ secrets.PRIVATE_UPLOADS_R2_BUCKET }}',
    PEOPLE_RETENTION_STARTS_ON: '${{ vars.PEOPLE_RETENTION_STARTS_ON }}' });
});

test('the migrations keep their approval, their conditions and their order', () => {
  const text = workflowText('deploy.yml'), deploy = readWorkflow(text), job = deploy.jobs.get('migrate');
  assert(text.includes('\non:\n  workflow_run:\n    workflows: ["CI"]\n    branches: [master]\n    types: [completed]\n\n'));
  assert.deepEqual([deploy.permissions, deploy.concurrency], [{ contents: 'read' }, { group: 'deploy-production', 'cancel-in-progress': 'false' }]);
  assert.equal(job.condition, "${{ github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.event == 'push' && github.event.workflow_run.head_repository.full_name == github.repository }}");
  assert(job.lines.includes('    environment: production'));
  assert.deepEqual(job.steps.map((step) => step.name), ['Refuse a commit master does not contain', ...FETCH, 'Verify migration tail and explicit 0044 approval', 'Apply pending Drizzle migrations']);
  assert(job.steps.every((step) => step.condition === null));
  const gate = job.step('Verify migration tail and explicit 0044 approval');
  assert.deepEqual([gate.run, gate.env], ['pnpm --filter @omnitwin/api db:verify-tail --deploy-gate', { DATABASE_URL: DATABASE, APPROVED_MIGRATION_0044_SHA256: '${{ vars.APPROVED_MIGRATION_0044_SHA256 }}' }]);
});

test('the Deploy workflow says what it did, and claims no deployment', (t) => {
  if (!canRunSteps(t)) return;
  const step = readWorkflow(workflowText('deploy.yml')).jobs.get('notify-railway').step('Print deploy context');
  const { status, stdout } = runStep({ run: step.run.replaceAll('${{ github.event.workflow_run.head_sha }}', 'a'.repeat(40)) });
  assert.equal(status, 0);
  assert.match(stdout, /^The production database has every migration of commit a{40}\.\nThis workflow deployed nothing\. /u);
  // Railway builds on the push itself: nothing here sets it going.
  assert.doesNotMatch(stdout, /triggering|then Railway/iu);
});

test('what a commit of master does not contain is refused before anything is fetched', (t) => {
  if (!canRunSteps(t)) return;
  const step = readWorkflow(workflowText('deploy.yml')).jobs.get('migrate').step('Refuse a commit master does not contain');
  const answer = (says) => runStep(step, { env: { HEAD_SHA: 'a'.repeat(40), REPO: 'o/r' }, programs: { gh: says } }).status;
  for (const good of ['identical', 'ahead']) assert.equal(answer(`echo ${good}`), 0, good);
  for (const bad of ['echo behind', 'echo diverged', 'echo', 'exit 1']) assert.equal(answer(bad), 1, bad);
});

test('no other workflow waits for the clean-up or the migrations by their group', () => {
  const groups = workflowNames().map((name) => readWorkflow(workflowText(name)).concurrency?.group).filter((group) => group !== undefined);
  assert.equal(new Set(groups).size, groups.length, JSON.stringify(groups));
});
