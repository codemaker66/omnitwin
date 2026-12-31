import assert from 'node:assert/strict';
import test from 'node:test';
import { flakyJobs, jobKind, percentile, report, summarise, waitOf } from './ci-health.mjs';

const at = (minute) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + minute * 60_000).toISOString();
const job = (name, created, started, completed, conclusion = 'success') => ({ name, conclusion, created: at(created), started: at(started), completed: at(completed) });
const run = (id, jobs, more = {}) => ({ id, attempt: 1, event: 'pull_request', sha: `s${id}`, conclusion: 'success', created: at(0), jobs, ...more });
const four = (end) => [job('Lint', 0, 1, 2), job('Build', 0, 0, 2), job('Test (web 1/2)', 0, 3, end), job('Test', end, end, end)];

test('a percentile is the nearest rank, and an empty list has none', () => {
  assert.equal(percentile([], 0.9), null);
  assert.equal(percentile([5], 0.9), 5);
  assert.equal(percentile([10, 1, 2, 3, 4, 5, 6, 7, 8, 9], 0.9), 9);
  assert.equal(percentile([10, 1, 2, 3, 4, 5, 6, 7, 8, 9], 0.5), 5);
});

test('a wait is from the run\'s creation, waiting for a machine included, to the end of its last job', () => {
  assert.equal(waitOf(run(1, four(9))), 9);
  assert.equal(waitOf(run(1, [...four(9), { ...job('Skipped', 0, 50, 60), conclusion: 'skipped' }])), 9);
  assert.equal(waitOf(run(1, [])), null);
});

test('the shards of one job are one job', () => {
  assert.equal(jobKind('Test (web 3/3)'), 'Test (web)');
  assert.equal(jobKind('E2E CPU (12/16)'), 'E2E CPU');
  assert.notEqual(jobKind('Test (web 1/2)'), jobKind('Test (API 1/2)'));
  assert.equal(jobKind('Browser release gate'), 'Browser release gate');
});

test('only green first tries count as waits, while every try counts as machine time', () => {
  const summary = summarise([run(1, four(9)), run(2, four(20), { conclusion: 'failure' }), run(3, four(30), { attempt: 2 }), run(4, four(11), { event: 'push' })]);
  assert.deepEqual(summary.waits.pull_request, { runs: 1, half: 9, nineInTen: 9 });
  assert.deepEqual(summary.waits.push, { runs: 1, half: 11, nineInTen: 11 });
  assert.equal(summary.machine, 4 * 3 + 6 + 17 + 27 + 8);
});

test('a landing that rested on the run of its pull request is counted by itself, and is nobody\'s wait', () => {
  const small = (id, names, more = {}) => run(id, [...names.map((name) => job(name, 0, 0, 1)), { ...job('Lint', 0, 0, 0), conclusion: 'skipped' }], { event: 'push', ...more });
  const rested = ['Change scope', 'Security Audit', 'Test'];
  const summary = summarise([run(1, four(11), { event: 'push' }), small(2, rested), small(3, ['Change scope', 'Test']),
    small(4, rested, { conclusion: 'failure' }), small(5, rested, { event: 'pull_request' })]);
  assert.deepEqual([summary.rested, summary.waits.push, summary.waits.pull_request.runs], [1, { runs: 1, half: 11, nineInTen: 11 }, 0]);
  assert.match(report(summary, { days: 7, repository: 'o/r' }), /not tested again: 1\./u);
});

test('the job that ends last is named, and the closing jobs never are', () => {
  const { jobs } = summarise([run(1, four(9))]);
  assert.equal(jobs.find((one) => one.name === jobKind('Test (web 1/2)')).last, 1);
  assert.equal(jobs.find((one) => one.name === 'Test').last, 0);
});

test('a job is flaky when it failed and passed on one commit, and not when the commit changed or it never passed', () => {
  const failed = (id, sha, more = {}) => run(id, [job('Lint', 0, 0, 1, 'failure')], { sha, conclusion: 'failure', ...more });
  const passed = (id, sha, more = {}) => run(id, [job('Lint', 0, 0, 1)], { sha, ...more });
  assert.deepEqual(flakyJobs([failed(1, 'a'), passed(2, 'b')]), []);
  assert.deepEqual(flakyJobs([failed(1, 'a'), failed(1, 'a', { attempt: 2 })]), []);
  // The two events test different trees of one commit: a pull request's is joined with its base.
  assert.deepEqual(flakyJobs([failed(1, 'a'), passed(2, 'a', { event: 'push' })]), []);
  const [lint] = flakyJobs([failed(1, 'a'), passed(1, 'a', { attempt: 2 })]);
  assert.equal(lint.name, 'Lint');
  assert.deepEqual(lint.failures.map(({ run: id, attempt }) => [id, attempt]), [[1, 1]]);
});

test('the report says plainly whether the aim is met', () => {
  const words = (end) => report(summarise([run(1, four(end))]), { days: 7, repository: 'o/r' });
  assert.match(words(4.5), /The aim is under 5: met\./u);
  assert.match(words(9), /The aim is under 5: not met\./u);
  assert.match(report(summarise([]), { days: 7, repository: 'o/r' }), /not met/u);
});
