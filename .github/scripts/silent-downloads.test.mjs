import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// A download of the code can go silent: the connection stands and nothing more comes. Git waits for that for good, so a
// workflow tells it when to give up (GIT_HTTP_LOW_SPEED_LIMIT, GIT_HTTP_LOW_SPEED_TIME), and actions/checkout then tries
// again, up to three times. Not every download that stands still ends by that, so a watcher starts before each checkout
// and ends from outside one of which no file has come (WATCH_THE_DOWNLOAD; ci.yml says why). Every job has a limit of its
// own besides, for whatever else may stand still in it.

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

/** The step that starts the watcher. */
const WATCH = ['      - name: Watch the download of the code', '        run: eval "$WATCH_THE_DOWNLOAD"'].join('\n');

/**
 * What a workflow says of the watcher: its text, with git's own account of the download that it shows, and each step that
 * fetches the code without the watcher's step right before it, under the same condition.
 */
function watching(text) {
  const written = text.split(/\r?\n/u);
  const lines = written.filter((line) => !/^\s*(?:#.*)?$/u.test(line));
  const steps = [];
  for (const line of lines) {
    if (/^ {0,6}\S/u.test(line)) steps.push([]);
    steps.at(-1)?.push(line);
  }
  const condition = (step) => step.find((line) => /^ {8}if: /u.test(line));
  const fetches = steps.map((step, index) => ({ step, before: steps[index - 1] ?? [] })).filter(({ step }) => step.some((line) => /^\s*(?:- )?uses:\s.*\bactions\/checkout\b/u.test(line)));
  const at = written.indexOf('  WATCH_THE_DOWNLOAD: >-');
  const after = written.slice(at + 1);
  const own = at === -1 ? [] : after.slice(0, after.findIndex((line) => !line.startsWith('    ')));
  return {
    text: own.map((line) => line.trim()).join(' '),
    // YAML makes one line of these, and knows no comment among them: a # would silence all that follows it. A line that stands deeper is not joined.
    odd: own.filter((line) => !/^ {4}(?!#|.*\s#)\S/u.test(line)),
    account: lines.filter((line) => /^\s*GIT_(?:CURL_VERBOSE|TRACE\w*):/u.test(line)),
    fetches: fetches.length,
    unwatched: fetches.filter(({ step, before }) => before.filter((line) => line !== condition(step)).join('\n') !== WATCH || condition(before) !== condition(step))
      .map(({ step }) => step[0].trim()),
  };
}

const files = readdirSync(WORKFLOWS).filter((name) => /\.ya?ml$/u.test(name)).map((name) => ({ name, text: readFileSync(join(WORKFLOWS, name), 'utf8') }))
  .map(({ name, text }) => ({ name, ...limits(text), watch: watching(text) }));
const OURS = files.find((one) => one.name === 'ci.yml').watch;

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

// Git's own account of the download, for the watcher to show: headers and packets, and never the files themselves.
const ACCOUNT = ['  GIT_TRACE_CURL: /tmp/download.log', '  GIT_TRACE_CURL_NO_DATA: 1', '  GIT_TRACE_PACKET: /tmp/download.log'];

for (const { name, seconds, jobs, watch } of files.filter((one) => one.jobs.some((job) => job.fetches))) {
  test(`${name}: a watcher starts before each download of the code`, () => {
    assert.ok(watch.fetches >= jobs.filter((job) => job.fetches).length, `${name}: a step that fetches the code is written in a way that this test does not read`);
    assert.deepEqual(watch.unwatched, [], `${name}: right before each step that uses actions/checkout stands, under the same condition:\n${WATCH}`);
    assert.equal(watch.text, OURS.text, `${name}: WATCH_THE_DOWNLOAD is written there as in ci.yml`);
    assert.deepEqual(watch.odd, [], `${name}: every line of WATCH_THE_DOWNLOAD begins four spaces in, and none holds a note`);
    assert.deepEqual(watch.account, ACCOUNT);
    // Git's own limit comes first: what it can give up by itself, it does.
    const after = [...watch.text.matchAll(/--older (\d+)/gu)].map((found) => Number(found[1]));
    assert.ok(after.length === 3 && after.every((one) => one > seconds), `${name}: the watcher may not come before git's own ${String(seconds)} s: ${after.join(', ')}`);
  });
}

test('the watcher is read as it is written', () => {
  const step = (words) => `      - name: ${words}\n`;
  const uses = '        uses: actions/checkout@v5\n';
  const read = (steps) => watching(`env:\n  WATCH_THE_DOWNLOAD: >-\n    one;\n    two\n\njobs:\n  one:\n    steps:\n${steps}`);
  assert.deepEqual(read(`${WATCH}\n\n      # Why it is there.\n${step('Checkout')}${uses}`), { text: 'one; two', odd: [], account: [], fetches: 1, unwatched: [] });
  assert.deepEqual(watching('env:\n  WATCH_THE_DOWNLOAD: >-\n    one;\n    # Why.\n      two;\n    three; # Why.\n    four\n\njobs:\n').odd, ['    # Why.', '      two;', '    three; # Why.']);
  const condition = "        if: github.event_name == 'push'\n";
  assert.deepEqual(read(`${WATCH.replace('\n', `\n${condition}`)}\n${step('Checkout')}${condition}${uses}`).unwatched, []);
  // Another condition than the checkout's, another step between the two, another text, none at all, a short step.
  for (const steps of [`${WATCH.replace('\n', `\n${condition}`)}\n${step('Checkout')}${uses}`, `${WATCH}\n${step('Checkout')}${condition}${uses}`,
    `${WATCH}\n${step('Other')}        run: echo\n${step('Checkout')}${uses}`, `${WATCH} || true\n${step('Checkout')}${uses}`, `${step('Checkout')}${uses}`, '      - uses: actions/checkout@v5\n']) {
    assert.equal(read(steps).unwatched.length, 1, steps);
  }
});

/** Whether this machine has what the watcher calls. CI's machines have it, and there it may not be left out. */
const HERE = process.platform === 'linux' && (process.env.GITHUB_ACTIONS === 'true' || spawnSync('pgrep', ['--older', '1', '--count', 'no-such-program']).status === 1);

/**
 * Runs the watcher's own text beside a stand-in for the checkout action, with seconds in place of its minutes. Both keep to
 * a session of their own, so that no other test's git is touched. A look that finds something leaves the file "seen", and
 * waits for the programs that end at it. Resolves with what the stand-in's log says.
 */
async function watched(standIn, { text = OURS.text, place = 'actions/checkout' } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'watched-'));
  const log = openSync(join(folder, 'log.txt'), 'w');
  try {
    mkdirSync(join(folder, place), { recursive: true });
    mkdirSync(join(folder, 'code'));
    const short = text.replaceAll('--older 200', '--older 2').replaceAll('--older 210', '--older 4').replaceAll('sleep 5', 'sleep 0.2').replaceAll('sleep 10', 'sleep 2').replaceAll('/tmp/download.log', join(folder, 'download.log'));
    writeFileSync(join(folder, 'step.sh'), `pgrep() { command pgrep --session 0 "$@" || return; touch ../seen; while command pgrep --session 0 --full "until .* [.][.]/seen" > /dev/null; do sleep 0.1; done; }\npkill() { command pkill --session 0 "$@"; }\neval "$WATCH_THE_DOWNLOAD"\n`);
    writeFileSync(join(folder, place, 'action.sh'), standIn);
    // The step ends before the checkout begins, as a job's steps do, and the action writes its log through a pipe.
    writeFileSync(join(folder, 'job.sh'), `bash -e ../step.sh || exit 9\nbash ../${place}/action.sh 2>&1 | cat >> ../log.txt\n`);
    const ended = await new Promise((resolve) => {
      const job = spawn('bash', ['../job.sh'], { cwd: join(folder, 'code'), detached: true, stdio: ['ignore', log, log],
        env: { ...process.env, GIT_TRACE_CURL: join(folder, 'download.log'), GIT_TRACE_CURL_NO_DATA: '1', GIT_TERMINAL_PROMPT: '0', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1', WATCH_THE_DOWNLOAD: short } });
      // A download that nobody ends would stand here for good, and this test with it, without a word.
      const late = setTimeout(() => { process.kill(-job.pid, 'SIGKILL'); }, 40_000);
      job.on('close', (code) => {
        clearTimeout(late);
        const left = spawnSync('pgrep', ['--session', String(job.pid), '--count', '.']).stdout.toString().trim();
        try { process.kill(-job.pid, 'SIGKILL'); } catch { /* nothing was left */ }
        resolve({ code, left: Number(left) });
      });
    });
    return { ...ended, said: readFileSync(join(folder, 'log.txt'), 'utf8') };
  } finally {
    closeSync(log);
    rmSync(folder, { recursive: true, force: true });
  }
}

test('a download that never begins is ended from outside, the log says how far it had come, and the next try gets through', { skip: !HERE, timeout: 60_000 }, async () => {
  const asked = [];
  const silentTwice = createServer((question, answer) => {
    asked.push(question.url);
    if (asked.length > 2) { answer.statusCode = 404; answer.end(); }
  });
  await new Promise((resolve) => { silentTwice.listen(0, '127.0.0.1', resolve); });
  try {
    // The key stands in a program's own line, where the list of programs shows it; bash names a program that was ended as the script does.
    const git = `git -c "http.extraheader=$KEY" ls-remote http://127.0.0.1:${String(silentTwice.address().port)}/nobody/nothing.git`;
    // The second time the program that asks stands still itself, and hears no request to end.
    const { said, code, left } = await watched(`KEY='AUTHORIZATION: basic bm90aGluZw=='\n${git}; echo "FIRST $?"\n(sleep 1; pkill --session 0 -STOP git-remote-http) & ${git}; echo "SECOND $?"\n${git}; echo "THIRD $?"\ntouch package.json; sleep 5\n`);
    assert.equal(code, 0, said);
    const [first, second = '', third = ''] = said.split(/^(?:FIRST|SECOND) \d+$/mu);
    for (const one of [first, second]) {
      assert.match(one, /^::warning::The download of the code had not begun after 200 seconds\./mu);
      assert.match(one, /git-remote-http/u);
      assert.match(one, /=> Send header: GET \/nobody\/nothing\.git\/info\/refs/u);
    }
    assert.doesNotMatch(said, /authorization|bm90aGluZw/iu);
    // The third is answered at once, nothing more is ended, and nothing is left behind.
    assert.match(third, /not found/iu);
    assert.doesNotMatch(third, /::warning::/u);
    assert.deepEqual({ asked: asked.length, left }, { asked: 3, left: 0 });
  } finally {
    silentTwice.closeAllConnections();
    silentTwice.close();
  }
});

/** By their names: a download that takes four seconds, and another program that is at work beside it, for a second longer. */
const slow = (beside, [work, itsWork, after] = ['sleep 4', 'sleep 5', 1]) => `ln -s "$(command -v bash)" ../git-remote-https\n(exec -a "${beside}" bash -c "${itsWork}; exit 0") &\n../git-remote-https -c "${work}; exit 0" & download=$!\nwait "$download"; echo "DOWNLOAD $?"\ntouch package.json; sleep ${String(after)}\n`;
/** The two of them are done as soon as the watcher has seen one of them, and the action goes on for a while. */
const DONE_ONCE_SEEN = 'until [ -e ../seen ]; do sleep 0.1; done';
const UNTIL_SEEN = [DONE_ONCE_SEEN, DONE_ONCE_SEEN, 6];

test('the watcher leaves alone a download whose files are coming, and goes when they are there', { skip: !HERE, timeout: 60_000 }, async () => {
  // Git writes the files down with one program when they are a hundred or more, with another when they are fewer, and checks them with a third.
  const [many, few, checked, last, other, unlogged] = await Promise.all([watched(slow('git index-pack --stdin')), watched(slow('git unpack-objects -q')),
    watched(slow('git rev-list --objects --stdin')), watched(slow('git index-pack --stdin', UNTIL_SEEN)), watched(slow('git maintenance run')),
    watched(slow('git maintenance run'), { place: 'another/action' })]);
  const alone = { code: 0, left: 0, said: 'DOWNLOAD 0\n' };
  assert.deepEqual([many, few, checked], [alone, alone, alone]);
  // One that is done between the watcher's two questions. Asked first about the download, it would find that, and then nothing that writes.
  assert.deepEqual(last, alone);
  // Without any of the three it is ended, and where the log cannot be found as well.
  assert.match(other.said, /^::warning::[^]*^DOWNLOAD 143$/mu);
  assert.equal(unlogged.said, 'DOWNLOAD 143\n');
});

test('where the watcher cannot tell, or has no text, the checkout goes on without it', { skip: !HERE, timeout: 60_000 }, async () => {
  const went = await Promise.all(['', OURS.text.replaceAll('pgrep', 'no-such-program')].map((text) => watched(slow('git maintenance run'), { text })));
  assert.deepEqual(went.map(({ code, said }) => ({ code, said })), [{ code: 0, said: 'DOWNLOAD 0\n' }, { code: 0, said: 'DOWNLOAD 0\n' }]);
});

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
