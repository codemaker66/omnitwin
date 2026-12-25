import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// A download of the code can go silent: the connection stands and nothing more comes. Git waits for that for good, so a
// workflow tells it when to give up (GIT_HTTP_LOW_SPEED_LIMIT, GIT_HTTP_LOW_SPEED_TIME), and actions/checkout then tries
// again, up to three times. Every job has a limit of its own besides, for whatever else may stand still in it.

/** While git is still being connected those two settings do not count. It gives that up by itself, after five minutes. */
const UNCONNECTED_S = 300;

const WORKFLOWS = join(dirname(fileURLToPath(import.meta.url)), '..', 'workflows');

/** What a workflow says to git, each job that fetches the code, and each job's own limit in minutes. */
function limits(text) {
  const lines = text.split(/\r?\n/u).map((line) => (/^\s*#/u.test(line) ? '' : line));
  const env = lines.indexOf('env:');
  const own = env === -1 ? [] : lines.slice(env + 1);
  const end = own.findIndex((line) => /^\S/u.test(line));
  const said = (name) => Number(new RegExp(`^ {2}${name}: (\\d+)$`, 'mu').exec((end === -1 ? own : own.slice(0, end)).join('\n'))?.[1]);
  const jobs = [];
  for (const line of lines.slice(lines.indexOf('jobs:') + 1)) {
    const name = /^ {2}([\w-]+):$/u.exec(line)?.[1];
    if (name !== undefined) jobs.push({ name, minutes: Number.NaN, fetches: false });
    const job = jobs.at(-1);
    if (job === undefined) continue;
    const minutes = /^ {4}timeout-minutes: (\d+)$/u.exec(line)?.[1];
    if (minutes !== undefined) job.minutes = Number(minutes);
    if (/^\s*(?:-\s*)?uses\s*:\s*['"]?actions\/checkout@/u.test(line)) job.fetches = true;
  }
  return { bytesASecond: said('GIT_HTTP_LOW_SPEED_LIMIT'), seconds: said('GIT_HTTP_LOW_SPEED_TIME'), jobs };
}

const files = readdirSync(WORKFLOWS).filter((name) => /\.ya?ml$/u.test(name))
  .map((name) => ({ name, ...limits(readFileSync(join(WORKFLOWS, name), 'utf8')) }));

test('ci.yml and every job of it are among those checked', () => {
  const ci = files.find((one) => one.name === 'ci.yml');
  assert.ok(ci !== undefined && ci.jobs.length > 15 && ci.jobs.filter((job) => job.fetches).length > 15, JSON.stringify(ci));
});

for (const { name, bytesASecond, seconds, jobs } of files) {
  test(`${name}: no job can stand still for good`, () => {
    assert.deepEqual(jobs.filter((job) => !(job.minutes > 0)).map((job) => `${name}: ${job.name} has no timeout-minutes`), []);
    if (!jobs.some((job) => job.fetches)) return;
    assert.ok(bytesASecond > 0 && seconds > 0, `${name} fetches the code and does not say when git gives up a silent download`);
    // Of 20,421 checkouts eight took longer than this, and all of them ended well: a shorter time could fail a slow one three times.
    assert.ok(seconds >= 180, `${name}: a slow download is no silent one`);
    // Time for one that is given up, the action's wait of up to 20 s, the next, and the work itself.
    const needed = Math.max(seconds, UNCONNECTED_S) + 100;
    assert.deepEqual(jobs.filter((job) => job.fetches && job.minutes * 60 < needed).map((job) => `${name}: ${job.name} has no time for a second try`), []);
  });
}

test('git gives up a server that takes the question and never answers, when it is told to in this way', { timeout: 60_000 }, async () => {
  const asked = [];
  const silent = createServer((question) => { asked.push(question.url); });
  await new Promise((resolve) => { silent.listen(0, '127.0.0.1', resolve); });
  try {
    const address = `http://127.0.0.1:${String(silent.address().port)}/nobody/nothing.git`;
    const environment = { ...process.env, GIT_HTTP_LOW_SPEED_LIMIT: '1000', GIT_HTTP_LOW_SPEED_TIME: '1', GIT_TERMINAL_PROMPT: '0', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' };
    const said = await new Promise((resolve) => {
      execFile('git', ['ls-remote', address], { env: environment }, (error, _out, words) => { resolve({ failed: error !== null, words }); });
    });
    assert.equal(said.failed, true);
    assert.match(said.words, /too slow/iu);
    assert.equal(asked.length, 1);
  } finally {
    silent.closeAllConnections();
    silent.close();
  }
});

test('reads a limit only where it counts', () => {
  const job = '  one:\n    timeout-minutes: 5\n    steps:\n      - uses: actions/checkout@v5\n        timeout-minutes: 1\n';
  const env = 'env:\n  GIT_HTTP_LOW_SPEED_LIMIT: 1000\n  GIT_HTTP_LOW_SPEED_TIME: 180\n';
  assert.deepEqual(limits(`${env}\njobs:\n${job}`), { bytesASecond: 1000, seconds: 180, jobs: [{ name: 'one', minutes: 5, fetches: true }] });
  // In a comment, in one job's own settings, or on a step alone it does not hold for the whole workflow or the whole job.
  assert.equal(limits(`#${env.replaceAll('\n  ', '\n#  ')}jobs:\n${job}`).seconds, Number.NaN);
  assert.equal(limits(`jobs:\n${job}    env:\n      GIT_HTTP_LOW_SPEED_TIME: 180\n`).seconds, Number.NaN);
  assert.equal(limits(`jobs:\n${job.replace('    timeout-minutes: 5\n', '')}`).jobs[0].minutes, Number.NaN);
  assert.equal(limits('jobs:\n  two:\n    timeout-minutes: 5\n    steps:\n      - run: echo\n').jobs[0].fetches, false);
});
