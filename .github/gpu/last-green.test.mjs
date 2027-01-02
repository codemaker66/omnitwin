import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decideFromGit } from './gpu-scope.mjs';
import { GitHubReader, REPOSITORY } from './hosted-gate.mjs';
import { CANDIDATES, CONFIRM_WINDOW_MS, WINDOW_MS, lastGreen } from './last-green.mjs';

const at = (letter) => letter.repeat(40);
const [A, B, C, D] = ['a', 'b', 'c', 'd'].map(at);
const run = (head_sha, run_number, conclusion = 'success', more = {}) => ({ id: 1000 + run_number, run_number, head_sha, head_branch: 'master', event: 'push',
  path: '.github/workflows/ci.yml', status: conclusion === null ? 'in_progress' : 'completed', conclusion, ...more });
const reply = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

/**
 * A stand-in GitHub. `history` is one line of commits, oldest first; a commit in `beside` is on no line with them. It narrows
 * the list of runs as GitHub does, unless `deaf` has it answer every run it holds. `fault(path, count)` may answer in its place.
 */
function gitHub({ history = [A, B, C, D], beside = [], runs = [], deaf = false, fault = () => undefined }) {
  const reads = [];
  const clock = { ms: 1_800_000_000_000 };
  const fetcher = async (url, options) => {
    assert.equal(options.method, 'GET'); assert.equal(options.headers.Authorization, 'Bearer a-token');
    const { pathname, searchParams } = new URL(url);
    reads.push(`${pathname.replace(`/repos/${REPOSITORY}/`, '')}?${searchParams}`);
    const fails = fault(reads.at(-1), reads.length);
    if (fails !== undefined) return fails;
    if (pathname.endsWith('/actions/workflows/ci.yml/runs')) {
      const wants = Object.fromEntries(searchParams);
      const listed = deaf ? runs : runs.filter((one) => one.event === wants.event && one.head_branch === wants.branch
        && one.conclusion === wants.status && (wants.head_sha === undefined || one.head_sha === wants.head_sha));
      return reply({ total_count: listed.length, workflow_runs: listed.slice(0, Number(wants.per_page)) });
    }
    const [, base, head] = /\/compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/u.exec(pathname);
    if (beside.includes(base)) return reply({ status: 'diverged', merge_base_commit: { sha: history[0] } });
    if (!history.includes(base) || !history.includes(head)) return reply({ message: 'Not Found' }, 404);
    const steps = history.indexOf(head) - history.indexOf(base);
    return reply({ status: steps === 0 ? 'identical' : steps > 0 ? 'ahead' : 'behind', merge_base_commit: { sha: steps < 0 ? head : base } });
  };
  const notes = [];
  return { reads, notes, clock, with: { api: new GitHubReader('a-token', fetcher), now: () => clock.ms,
    sleep: async (ms) => { clock.ms += ms; }, note: (line) => { notes.push(line); } } };
}
const choose = (github, head = D, branch = 'master') => lastGreen({ branch, head }, github.with);
const confirm = (github, commit, head = D, branch = 'master') => lastGreen({ branch, head, commit }, github.with);

test('a push is compared with the last commit whose run was green, not with a cancelled or failed one after it', async () => {
  const runs = [run(D, 9, null), run(C, 8, 'cancelled'), run(B, 7, 'failure'), run(A, 6)];
  for (const deaf of [false, true]) {
    const github = gitHub({ runs, deaf });
    assert.equal((await choose(github)).commit, A);
    assert.deepEqual(github.reads, ['actions/workflows/ci.yml/runs?event=push&status=success&branch=master&per_page=20', `compare/${A}...${D}?per_page=1&page=2`]);
  }
  assert.equal((await choose(gitHub({ runs: [run(C, 8), ...runs.slice(2)] }))).commit, C);
});

test('of the green runs only a push to this very branch counts, whatever GitHub answers with', async () => {
  for (const other of [{ event: 'pull_request' }, { event: 'workflow_dispatch' }, { head_branch: 'release/next' }, { path: '.github/workflows/deploy.yml' },
    { status: 'in_progress' }, { conclusion: 'cancelled' }, { conclusion: 'skipped' }, { head_sha: 'c' }, { head_sha: null }]) {
    const runs = [run(C, 8, 'success', other), run(A, 6)];
    assert.equal((await choose(gitHub({ runs, deaf: true }))).commit, A, JSON.stringify(other));
    assert.equal((await confirm(gitHub({ runs, deaf: true }), C)).commit, '', JSON.stringify(other));
  }
  assert.equal((await choose(gitHub({ runs: [run(C, 8, 'success', { head_branch: 'release/next' }), run(A, 6)] }), D, 'release/next')).commit, C);
  // The same workflow, with the branch that GitHub may write behind it.
  assert.equal((await choose(gitHub({ runs: [run(C, 8, 'success', { path: '.github/workflows/ci.yml@master' }), run(A, 6)] }))).commit, C);
});

test('a green commit that does not come before this one is never used', async () => {
  // An older run that is started again finds newer green commits, and its own.
  const runs = [run(D, 9), run(C, 8), run(B, 7), run(A, 6)];
  assert.equal((await choose(gitHub({ runs }), B)).commit, A);
  assert.equal((await choose(gitHub({ runs: runs.slice(0, 3) }), B)).commit, '');
  assert.equal((await choose(gitHub({ runs: [run(at('e'), 8), run(A, 6)], beside: [at('e')] }))).commit, A);
  for (const commit of [C, D]) assert.equal((await confirm(gitHub({ runs }), commit, B)).commit, '', commit);
  assert.equal((await confirm(gitHub({ runs: [run(at('e'), 8)], beside: [at('e')] }), at('e'))).commit, '');
});

test('after a few green commits that do not come before this one the search is given up', async () => {
  const others = Array.from({ length: CANDIDATES }, (_, index) => at(`${index}`));
  const github = gitHub({ runs: [...others.map((sha, index) => run(sha, 90 - index)), run(A, 6)], beside: others });
  const answer = await choose(github);
  assert.equal(answer.commit, ''); assert.match(answer.why, /^none of the last 5 green runs of master is of a commit before this one$/u);
  assert.equal(github.reads.length, 1 + CANDIDATES);
});

test('a GitHub that does not answer, refuses or answers something else leaves no commit, and is not asked for ever', async () => {
  const runs = [run(C, 8)];
  const cut = () => { throw new TypeError('fetch failed'); };
  for (const [name, broken, readAgain] of [['no answer', cut, true], ['a refusal', () => reply({ message: 'API rate limit exceeded' }, 403), true],
    ['an error of its own', () => reply('oops', 502), true], ['no such thing', () => reply({ message: 'Not Found' }, 404), false],
    ['no JSON', () => reply('<html>'), false], ['another answer', () => reply({}), false], ['null', () => reply('null'), false]]) {
    // The gate's own question is asked for longer: the run fails when it alone gets no answer.
    for (const part of ['actions/', 'compare/']) for (const [ask, window, times] of [[choose, WINDOW_MS, 4], [(github) => confirm(github, C), CONFIRM_WINDOW_MS, 13]]) {
      const github = gitHub({ runs, fault: (path) => (path.startsWith(part) ? broken() : undefined) });
      const from = github.clock.ms, answer = await ask(github);
      assert.equal(answer.commit, '', `${name} at ${part}`); assert.match(answer.why, /^it could not be told: /u);
      assert.equal(github.reads.filter((path) => path.startsWith(part)).length, readAgain ? times : 1, `${name} at ${part}`);
      assert(github.clock.ms - from <= window); assert.equal(github.notes.length, readAgain ? 1 : 0);
    }
  }
});

test('one read that fails is made again, and the answer stands', async () => {
  for (const ask of [choose, (github) => confirm(github, C)]) {
    const github = gitHub({ runs: [run(C, 8)], fault: (_, count) => (count === 1 ? reply('busy', 503) : undefined) });
    assert.equal((await ask(github)).commit, C); assert.equal(github.reads.length, 3);
  }
});

test('the gate asks GitHub itself about the commit it was handed, and takes no other in its place', async () => {
  const runs = [run(D, 9, null), run(C, 8, 'cancelled'), run(B, 7), run(A, 6)];
  const github = gitHub({ runs });
  assert.equal((await confirm(github, A)).commit, A);
  assert.deepEqual(github.reads, [`actions/workflows/ci.yml/runs?event=push&status=success&branch=master&head_sha=${A}&per_page=5`, `compare/${A}...${D}?per_page=1&page=2`]);
  // GitHub may leave the head out of its search and answer with the runs of others: those speak for themselves only.
  for (const deaf of [false, true]) assert.equal((await confirm(gitHub({ runs, deaf }), C)).commit, '');
  const nothing = gitHub({ runs });
  for (const commit of ['', 'HEAD', A.slice(1), A.toUpperCase(), undefined, `${A}\n`]) assert.equal((await confirm(nothing, commit)).commit, '', String(commit));
  assert.deepEqual(nothing.reads, []);
});

test('a question without a branch or a full commit is not put to GitHub', async () => {
  const github = gitHub({ runs: [run(C, 8)] });
  for (const [branch, head] of [['', D], [undefined, D], ['master', ''], ['master', undefined], ['master', D.slice(1)]]) {
    assert.equal((await lastGreen({ branch, head }, github.with)).commit, '');
    assert.equal((await lastGreen({ branch, head, commit: C }, github.with)).commit, '');
  }
  assert.deepEqual(github.reads, []);
});

// The rule and the scope rule together, on real commits: four pushes, one after the other.
function pushes(t) {
  const root = mkdtempSync(join(tmpdir(), 'last-green-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '--quiet'); git('config', 'user.name', 'Somebody'); git('config', 'user.email', 'somebody@example.com'); git('config', 'commit.gpgsign', 'false');
  const push = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text);
    git('add', '.'); git('commit', '--quiet', '-m', path);
    return git('rev-parse', 'HEAD');
  };
  const history = [push('packages/api/src/one.ts', '1\n'), push('packages/web/src/twin/Tour.tsx', '1\n'), push('packages/api/src/two.ts', '1\n'), push('packages/api/src/three.ts', '1\n')];
  const cardAsked = async (head, runs) => {
    const github = gitHub({ history, runs });
    const chosen = await choose(github, head), confirmed = await confirm(github, chosen.commit, head);
    const decisions = [chosen, confirmed].map(({ commit }) => decideFromGit(commit, head, root).required);
    assert.equal(decisions[0], decisions[1], 'the scope job and the gate decide alike');
    return decisions[0];
  };
  return { history, cardAsked };
}

test('a change to the tour whose run was cancelled or failed still asks for the card at the next push, until a run is green', async (t) => {
  const { history: [first, tour, api, last], cardAsked } = pushes(t);
  for (const ended of ['cancelled', 'failure', 'timed_out', null]) {
    assert.equal(await cardAsked(api, [run(tour, 2, ended), run(first, 1)]), true, `${ended}`);
    assert.equal(await cardAsked(last, [run(api, 3, 'cancelled'), run(tour, 2, ended), run(first, 1)]), true, `${ended}, twice`);
  }
  assert.equal(await cardAsked(api, [run(tour, 2), run(first, 1)]), false);
  assert.equal(await cardAsked(last, [run(api, 3, 'cancelled'), run(tour, 2), run(first, 1)]), false);
  assert.equal(await cardAsked(last, [run(api, 3), run(tour, 2, 'cancelled'), run(first, 1)]), false);
  assert.equal(await cardAsked(api, []), true);
});

// As the workflow's steps run it: the answer alone on standard output, the reason in the log.
const HERE = dirname(fileURLToPath(import.meta.url));
test('the command prints the commit or an empty line, and never fails for GitHub\'s sake', async (t) => {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(pathname.endsWith('/runs') ? { workflow_runs: [run(C, 8)] } : { status: 'ahead', merge_base_commit: { sha: C } }));
  });
  await new Promise((ready) => { server.listen(0, '127.0.0.1', ready); });
  t.after(() => server.close());
  const folder = mkdtempSync(join(tmpdir(), 'last-green-cli-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const diverted = join(folder, 'fetch.mjs');
  writeFileSync(diverted, `const real = globalThis.fetch;\nglobalThis.fetch = (url, options) => { const to = new URL(url); return real('http://127.0.0.1:${server.address().port}' + to.pathname + to.search, options); };\n`);
  const command = (args, env) => new Promise((done) => {
    execFile(process.execPath, ['--import', pathToFileURL(diverted).href, join(HERE, 'last-green.mjs'), ...args], { encoding: 'utf8',
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot ?? '', GITHUB_EVENT_NAME: 'push', GITHUB_REPOSITORY: REPOSITORY, GITHUB_REF_NAME: 'master', GITHUB_SHA: D, GH_TOKEN: 'a-token', ...env } },
    (error, stdout, stderr) => done({ code: error?.code ?? 0, stdout, stderr }));
  });
  const [chosen, confirmed, empty, change, elsewhere, noToken, wrong, twice] = await Promise.all([command(['--choose']), command(['--confirm', C]), command(['--confirm', '']),
    command(['--choose'], { GITHUB_EVENT_NAME: 'pull_request' }), command(['--choose'], { GITHUB_REPOSITORY: 'someone/fork' }), command(['--choose'], { GH_TOKEN: '' }), command([]), command(['--choose', C])]);
  assert.deepEqual([chosen.code, chosen.stdout], [0, `${C}\n`]); assert.match(chosen.stderr, new RegExp(`^Compared with ${C}: .+ was green tested ${C}\\.\\n$`, 'u'));
  assert.deepEqual([confirmed.code, confirmed.stdout], [0, `${C}\n`]);
  for (const answer of [empty, change, elsewhere]) {
    assert.deepEqual([answer.code, answer.stdout], [0, '\n']); assert.match(answer.stderr, /^Compared with nothing, so everything is asked for: /u);
  }
  // A step that cannot even ask fails, and its workflow line then goes on without a commit.
  for (const answer of [noToken, wrong, twice]) assert.deepEqual([answer.code, answer.stdout], [1, '']);
  for (const { stdout, stderr } of [chosen, confirmed, empty, change, elsewhere, noToken, wrong, twice]) assert(!`${stdout}${stderr}`.includes('a-token'));
});
