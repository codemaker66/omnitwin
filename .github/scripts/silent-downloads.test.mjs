import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// A download of the code can go silent: the connection stands and nothing more comes. More often it crawls: the files come,
// at a few hundred KB a second, and all of ours take the better part of an hour. Git waits for either for good, so a workflow
// tells it when to give up (GIT_HTTP_LOW_SPEED_LIMIT, GIT_HTTP_LOW_SPEED_TIME), and actions/checkout then tries again over a
// new connection, up to three times. Every job has a limit of its own besides, for whatever else may stand still in it.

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
    assert.ok(bytesASecond > 0 && seconds > 0, `${name} fetches the code and does not say when git gives up a download`);
    // A crawl comes at 14 to 350 KB a second. Of 20,421 downloads that ended well the slowest came at about 2 MB a second.
    assert.ok(bytesASecond >= 500_000, `${name}: a download that crawls would be waited for`);
    assert.ok(bytesASecond <= 2_000_000, `${name}: a download that is only slow would be given up`);
    // Three tries of 20 seconds each have all ended in one bad spell of GitHub's. Longer than a minute only costs the job more.
    assert.ok(seconds >= 45 && seconds <= 90, `${name}: too soon, or too late, to try again`);
    // Time for two that are given up, with the action's wait of up to 20 s after each, a third that is well, and the work itself.
    const needed = Math.max(2 * (seconds + 20), UNCONNECTED_S) + 100;
    assert.deepEqual(jobs.filter((job) => job.fetches && job.minutes * 60 < needed).map((job) => `${name}: ${job.name} has no time for a second try`), []);
  });
}

/** A real git asks a server of ours, with the limit that ci.yml gives and `seconds` in place of its minute. */
async function ask(answer, seconds) {
  const asked = [];
  const server = createServer((question, reply) => { asked.push(question.url); answer(reply); });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  try {
    const address = `http://127.0.0.1:${String(server.address().port)}/nobody/nothing.git`;
    const environment = {
      ...process.env, GIT_HTTP_LOW_SPEED_LIMIT: String(files.find((one) => one.name === 'ci.yml').bytesASecond), GIT_HTTP_LOW_SPEED_TIME: String(seconds),
      GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1',
    };
    const said = await new Promise((resolve) => {
      execFile('git', ['ls-remote', address], { env: environment, timeout: 30_000 }, (error, _out, words) => { resolve({ failed: error !== null, words }); });
    });
    return { ...said, asked: asked.length };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

/** Sends so many bytes in every second, by the clock and not by the number of its turns, for so long. */
const comes = (bytesASecond, forMs) => (reply) => {
  const began = performance.now();
  let sent = 0;
  reply.writeHead(200, { 'content-type': 'application/x-git-upload-pack-advertisement' });
  const turn = setInterval(() => {
    const passed = performance.now() - began;
    const due = Math.floor(Math.min(passed, forMs) * bytesASecond / 1_000) - sent;
    if (due > 0) reply.write(Buffer.alloc(due, '0'));
    sent += Math.max(0, due);
    if (passed < forMs) return;
    clearInterval(turn);
    reply.end();
  }, 20);
  reply.on('close', () => { clearInterval(turn); });
};

test('git gives up a server that takes the question and never answers', { timeout: 60_000 }, async () => {
  const said = await ask(() => undefined, 1);
  assert.equal(said.failed, true);
  assert.match(said.words, /too slow/iu);
  assert.equal(said.asked, 1);
});

test('git gives up an answer that crawls, although something comes at every moment', { timeout: 60_000 }, async () => {
  const said = await ask(comes(350_000, 20_000), 2);
  assert.match(said.words, /too slow/iu);
  assert.equal(said.asked, 1);
});

test('git does not give up an answer that is only slow', { timeout: 60_000 }, async () => {
  // It is no git's answer, so git refuses it in the end: for what it says, not for how long it took.
  const said = await ask(comes(4_000_000, 4_000), 2);
  assert.equal(said.failed, true);
  assert.doesNotMatch(said.words, /too slow/iu);
  assert.equal(said.asked, 1);
});

test('reads a limit only where it counts', () => {
  const job = '  one:\n    timeout-minutes: 5\n    steps:\n      - uses: actions/checkout@v5\n        timeout-minutes: 1\n';
  const env = 'env:\n  GIT_HTTP_LOW_SPEED_LIMIT: 1000000\n  GIT_HTTP_LOW_SPEED_TIME: 60\n';
  assert.deepEqual(limits(`${env}\njobs:\n${job}`), { bytesASecond: 1_000_000, seconds: 60, jobs: [{ name: 'one', minutes: 5, fetches: true }] });
  // In a comment, in one job's own settings, or on a step alone it does not hold for the whole workflow or the whole job.
  assert.equal(limits(`#${env.replaceAll('\n  ', '\n#  ')}jobs:\n${job}`).seconds, Number.NaN);
  assert.equal(limits(`jobs:\n${job}    env:\n      GIT_HTTP_LOW_SPEED_TIME: 60\n`).seconds, Number.NaN);
  assert.equal(limits(`jobs:\n${job.replace('    timeout-minutes: 5\n', '')}`).jobs[0].minutes, Number.NaN);
  assert.equal(limits('jobs:\n  two:\n    timeout-minutes: 5\n    steps:\n      - run: echo\n').jobs[0].fetches, false);
});
