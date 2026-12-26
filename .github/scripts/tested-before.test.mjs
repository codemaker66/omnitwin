import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ALWAYS_WHOLE, alwaysWhole, checkoutAt, gitHub, leftOut, testedBefore, treesNamed } from './tested-before.mjs';
import { repository } from './scope-test-repository.mjs';

const HERE = import.meta.dirname;
const WORKFLOW = readFileSync(join(HERE, '..', 'workflows', 'ci.yml'), 'utf8').split('\r\n').join('\n');
const OURS = 'venue/planner', PATH = '.github/workflows/ci.yml', CARD = 'GPU performance (required)';
const id = (letter) => letter.repeat(40);
const [LANDED, HEAD, LAST, TREE] = [id('a'), id('b'), id('c'), id('d')];
const NOW = Date.parse('2026-12-24T19:12:20Z');
const hoursAgo = (hours) => new Date(NOW - hours * 3_600_000).toISOString();
const named = (tree, conclusion = 'success') => ({ name: `This run tests the tree ${tree}`, conclusion });
const jobs = (...changed) => ['Change scope', 'Security Audit', 'Lint', 'Test (API 1/3)', 'Test', 'Browser release gate', CARD]
  .map((name) => ({ name, conclusion: name === CARD ? 'skipped' : 'success',
    steps: name === 'Change scope' ? [{ name: 'Checkout the head commit', conclusion: 'success' }, named(TREE)] : [{ name: 'Checkout', conclusion: 'success' }] }))
  .map((job) => ({ ...job, ...Object.fromEntries(changed.filter(([name]) => name === job.name).map(([, conclusion]) => ['conclusion', conclusion])) }));

/** A landing whose tree the pull request's run has tested, as GitHub and the checkout tell it. Each case changes one thing. */
function world() {
  const master = { id: 700, run_number: 70, path: PATH, event: 'push', head_branch: 'master', head_sha: LAST, status: 'completed', conclusion: 'success', run_attempt: 1, created_at: hoursAgo(3) };
  const pulls = { id: 800, run_number: 80, path: PATH, event: 'pull_request', head_sha: HEAD, head_repository: { full_name: OURS }, status: 'completed', conclusion: 'success', run_attempt: 1, created_at: hoursAgo(1) };
  return {
    landing: { repository: OURS, branch: 'master', sha: LANDED, attempt: 1 },
    master: [master], runs: [pulls], jobs: { 700: jobs(), 800: jobs() },
    pulls: [{ number: 12, merged_at: hoursAgo(0.01), merge_commit_sha: LANDED, base: { ref: 'master', repo: { full_name: OURS } }, head: { sha: HEAD, repo: { full_name: OURS } } }],
    changed: ['packages/web/src/App.tsx', 'packages/web/src/App.css'], card: false, tree: TREE,
  };
}
async function ask(change = () => {}) {
  const at = world(); change(at);
  const github = {
    runs: async (query) => {
      if (query.event === 'push') { assert.deepEqual(query, { event: 'push', branch: 'master', status: 'success' }); return at.master; }
      assert.deepEqual(query, { event: 'pull_request', head_sha: HEAD }); return at.runs;
    },
    jobs: async (run) => at.jobs[run],
    pullsOf: async (sha) => { assert.equal(sha, LANDED); return at.pulls; },
  };
  const checkout = {
    treeOf: (commit) => { assert.equal(commit, LANDED); return at.tree; },
    changedSince: (base, head) => { assert.deepEqual([base, head], [at.master[0].head_sha, LANDED]); return at.changed; },
    asksForTheCard: (base, head) => { assert.deepEqual([base, head], [at.master[0].head_sha, LANDED]); return at.card; },
  };
  return testedBefore(at.landing, { github, checkout, now: NOW });
}

test('a landing whose very tree the pull request\'s run tested whole rests on that run, and says which', async () => {
  const answer = await ask();
  assert.equal(answer.run, 800);
  assert.match(answer.why, new RegExp(`pull request 12's last run \\(800\\) tested this very tree, ${TREE}, whole`, 'u'));
  assert.match(answer.why, /own last whole run is 700/u);
});

test('so does one that asks for the graphics card, when that run used it', async () => {
  assert.equal((await ask((at) => { at.card = true; at.jobs[800] = jobs([CARD, 'success']); })).run, 800);
});

test('anything else is a no, each for its own reason', async () => {
  const cases = {
    'another tree': [(at) => { at.tree = id('e'); }, /tested another tree/u],
    'no tree named': [(at) => { at.jobs[800][0].steps.pop(); }, /names no tree/u],
    'a tree named in other words': [(at) => { at.jobs[800][0].steps = [named(''), named(`${TREE}x`), named(TREE.slice(1)), { ...named(TREE), name: `Not: ${named(TREE).name}` }]; }, /names no tree/u],
    'a tree named by a step that did not run': [(at) => { at.jobs[800][0].steps = [named(TREE, 'skipped')]; }, /names no tree/u],
    'a tree named by another job': [(at) => { at.jobs[800][2].steps.push(at.jobs[800][0].steps.pop()); }, /names no tree/u],
    'two trees named': [(at) => { at.jobs[800][0].steps.push(named(id('e'))); }, /more than one tree/u],
    'a short path': [(at) => { at.jobs[800] = jobs(['Test (API 1/3)', 'skipped']); }, /not whole: its job "Test \(API 1\/3\)" was skipped/u],
    'a job that is not finished': [(at) => { at.jobs[800] = jobs(['Lint', null]); }, /"Lint" was not finished/u],
    'the audit red': [(at) => { at.jobs[800] = jobs(['Security Audit', 'failure']); }, /"Security Audit" was failure/u],
    'the card red': [(at) => { at.jobs[800] = jobs([CARD, 'failure']); }, /"GPU performance \(required\)" was failure/u],
    'no jobs at all': [(at) => { at.jobs[800] = []; }, /required Test did not pass/u],
    'the card owed and not used': [(at) => { at.card = true; }, /asks for the graphics card/u],
    'a red run': [(at) => { at.runs[0].conclusion = 'failure'; }, /\(800\) is failure/u],
    'a cancelled run': [(at) => { at.runs[0].conclusion = 'cancelled'; }, /\(800\) is cancelled/u],
    'a run under way': [(at) => { Object.assign(at.runs[0], { status: 'in_progress', conclusion: null }); }, /\(800\) is in_progress/u],
    'a second attempt': [(at) => { at.runs[0].run_attempt = 2; }, /only at attempt 2/u],
    'a day old': [(at) => { at.runs[0].created_at = hoursAgo(24.1); }, /older than 24 hours/u],
    'a run from the future': [(at) => { at.runs[0].created_at = hoursAgo(-1); }, /older than 24 hours/u],
    'a run of no known time': [(at) => { delete at.runs[0].created_at; }, /older than 24 hours/u],
    'a newer run of the same commit that failed': [(at) => { at.runs.push({ ...at.runs[0], id: 801, run_number: 81, conclusion: 'failure' }); }, /\(801\) is failure/u],
    'another workflow': [(at) => { at.runs[0].path = '.github/workflows/journeys.yml'; }, /not one of this workflow/u],
    'a run started by a push': [(at) => { at.runs[0].event = 'push'; }, /not one of this workflow/u],
    'a run of another commit': [(at) => { at.runs[0].head_sha = id('f'); }, /not one of this workflow/u],
    'a run of a copy of the repository': [(at) => { at.runs[0].head_repository.full_name = 'somebody/planner'; }, /not one of this workflow/u],
    'no run': [(at) => { at.runs = []; }, /was not found/u],
    'a pull request from a copy': [(at) => { at.pulls[0].head.repo.full_name = 'somebody/planner'; }, /came from another repository/u],
    'a pull request whose copy is gone': [(at) => { at.pulls[0].head.repo = null; }, /came from another repository/u],
    'no pull request': [(at) => { at.pulls = []; }, /exactly one pull request/u],
    'two pull requests': [(at) => { at.pulls.push({ ...at.pulls[0], number: 13 }); }, /exactly one pull request/u],
    'a pull request that only holds the commit': [(at) => { at.pulls[0].merge_commit_sha = id('f'); }, /exactly one pull request/u],
    'a pull request into another branch': [(at) => { at.pulls[0].base.ref = 'release/1'; }, /exactly one pull request/u],
    'a pull request not landed': [(at) => { at.pulls[0].merged_at = null; }, /exactly one pull request/u],
    'a second attempt of this run': [(at) => { at.landing.attempt = 2; }, /asked for a second time/u],
    'an attempt that nobody told': [(at) => { at.landing.attempt = NaN; }, /asked for a second time/u],
    'no run of master passed': [(at) => { at.master = []; }, /no run of master is known to have passed/u],
    'only another branch passed': [(at) => { at.master[0].head_branch = 'release/1'; }, /no run of master is known to have passed/u],
    'no whole run of master in a day': [(at) => { at.master[0].created_at = hoursAgo(24.1); }, /no whole run of its own in 24 hours/u],
    'only runs of master that rested on others': [(at) => { at.jobs[700] = jobs(['Lint', 'skipped'], ['Test (API 1/3)', 'skipped']); }, /no whole run of its own in 24 hours/u],
  };
  for (const [name, [change, why]] of Object.entries(cases)) {
    const answer = await ask(change);
    assert.equal(answer.run, null, name);
    assert.match(answer.why, why, name);
  }
});

test('master\'s own whole run is looked for behind the ones that rested on others, and what is new is counted from the newest', async () => {
  const answer = await ask((at) => {
    const rested = { ...at.master[0], id: 710, run_number: 71, head_sha: id('9'), created_at: hoursAgo(1) };
    // GitHub's order is not relied on.
    at.master.push(rested); at.master.reverse();
    at.jobs[710] = jobs(['Lint', 'skipped'], ['Test (API 1/3)', 'skipped']);
  });
  assert.equal(answer.run, 800);
  assert.match(answer.why, /own last whole run is 700/u);
});

test('a landing that changes the checks, the database, how the product is put live or what is installed always gets the whole run', async () => {
  for (const names of Object.values(ALWAYS_WHOLE)) for (const name of names) {
    const path = name.endsWith('/') ? `${name}deep/file.txt` : name;
    const answer = await ask((at) => { at.changed.push(path); });
    assert.equal(answer.run, null, path);
    assert.match(answer.why, /always gets a whole run/u, path);
    // The whole name counts, not its beginning.
    if (!name.endsWith('/')) assert.equal(alwaysWhole(`${name}x`), null, path);
  }
  // Named here apart from the list, so that one cannot quietly leave it.
  for (const path of ['.github/workflows/ci.yml', '.github/gpu/gpu-scope.mjs', 'scripts/check.sh', 'packages/api/drizzle/0126_next.sql',
    'packages/api/drizzle/meta/_journal.json', 'Dockerfile', '.dockerignore', '.railway/railway.ts', 'packages/web/vercel.json',
    'packages/api/src/scripts/migrate-before-deploy.ts', 'packages/api/src/scripts/verify-migration-tail-readiness.ts',
    'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) assert.notEqual(alwaysWhole(path), null, path);
  assert.equal(alwaysWhole('packages/web/scripts/build.mjs'), null, 'a folder of the same name elsewhere');
  // Each is there, so a misspelt name cannot let anything through.
  const tracked = spawnSync('git', ['ls-files', '--', ...Object.values(ALWAYS_WHOLE).flat()], { cwd: join(HERE, '..', '..'), encoding: 'utf8' }).stdout.split('\n');
  for (const name of Object.values(ALWAYS_WHOLE).flat()) assert.ok(tracked.some((path) => (name.endsWith('/') ? path.startsWith(name) : path === name)), name);
  // A machine starts from what master's last whole run kept, so whatever names that must be here too.
  const keys = [...WORKFLOW.matchAll(/hashFiles\(([^)]*)\)/gu)].flatMap(([, list]) => [...list.matchAll(/'([^']+)'/gu)].map(([, name]) => name));
  assert.ok(keys.length > 0);
  for (const key of keys) assert.notEqual(alwaysWhole(key), null, key);
  assert.notEqual(alwaysWhole('pnpm-lock.yaml'), null);
});

test('whatever the survey tools\' tests are run for always gets the whole run, so that no landing after it can leave them out', () => {
  const [, list] = /git diff --quiet "\$BASE_SHA" HEAD -- (tools\/surveyed-rooms[^;]*); then/u.exec(WORKFLOW);
  const watched = list.split(/[\s\\]+/u).filter((name) => name !== '');
  assert.ok(watched.length > 5);
  // A folder is written without its slash there: what lies in it counts.
  for (const name of watched) assert.notEqual(alwaysWhole(/\.\w+$/u.test(name) ? name : `${name}/deep/file.py`), null, name);
});

test('a run left something out when any job but the graphics card\'s did not pass', () => {
  assert.equal(leftOut(jobs()), null);
  assert.equal(leftOut(jobs([CARD, 'success'])), null);
  assert.match(leftOut(jobs(['Test', 'skipped'])), /Test did not pass/u);
  assert.match(leftOut(jobs([CARD, 'cancelled'])), /cancelled/u);
});

test('GitHub is asked for whole lists, and a list that is longer than its page is no answer', () => {
  const asked = [];
  const answers = (answer) => gitHub(OURS, (path) => { asked.push(path); return JSON.stringify(answer); });
  assert.deepEqual(answers({ workflow_runs: [{ id: 1 }] }).runs({ event: 'push', branch: 'release/1', status: 'success' }), [{ id: 1 }]);
  assert.deepEqual(answers({ total_count: 1, jobs: [{ name: 'Test' }] }).jobs(5), [{ name: 'Test' }]);
  assert.deepEqual(answers([{ number: 3 }]).pullsOf(LANDED), [{ number: 3 }]);
  assert.deepEqual(asked, [
    'repos/venue/planner/actions/workflows/ci.yml/runs?event=push&branch=release%2F1&status=success&per_page=30',
    'repos/venue/planner/actions/runs/5/jobs?filter=latest&per_page=100', `repos/venue/planner/commits/${LANDED}/pulls`]);
  assert.throws(() => answers({ total_count: 101, jobs: [{ name: 'Test' }] }).jobs(5), /not read whole/u);
  assert.throws(() => answers({ message: 'Not Found' }).jobs(5), /not read whole/u);
});

test('the checkout fetches the commit it is compared with, and tells the tree, what is new and whether that asks for the graphics card', (t) => {
  const origin = repository('tested-before-'); t.after(origin.cleanup);
  origin.git('config', 'uploadpack.allowAnySHA1InWant', 'true');
  const base = origin.commit({ 'packages/web/src/App.tsx': 'export const app = 1;\n', 'docs/a.md': 'a\n' }, 'start');
  const plain = origin.commit({ 'packages/web/src/App.tsx': 'export const app = 2;\n' }, 'a page');
  const drawn = origin.commit({ 'packages/web/src/twin/view.ts': 'export const view = 1;\n' }, 'the tour');
  const clone = mkdtempSync(join(tmpdir(), 'tested-before-clone-')); t.after(() => { rmSync(clone, { recursive: true, force: true }); });
  const cloned = spawnSync('git', ['clone', '--quiet', '--depth=1', `file://${origin.root.split('\\').join('/')}`, clone], { encoding: 'utf8' });
  assert.equal(cloned.status, 0, cloned.stderr);
  const checkout = checkoutAt(clone);
  assert.equal(checkout.treeOf(drawn), origin.git('rev-parse', `${drawn}^{tree}`));
  assert.deepEqual(checkout.changedSince(base, drawn), ['packages/web/src/App.tsx', 'packages/web/src/twin/view.ts']);
  assert.equal(checkout.asksForTheCard(plain, drawn), true);
  assert.equal(checkoutAt(origin.root).asksForTheCard(base, plain), false);
  for (const bad of [id('e'), '', 'master', undefined]) assert.throws(() => checkout.changedSince(bad, drawn), undefined, String(bad));
});

/** The script as the workflow starts it, with a stand-in for GitHub's command that answers from a file. */
function started(t, { answers = null, env = {} } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'tested-before-run-')); t.after(() => { rmSync(folder, { recursive: true, force: true }); });
  const [output, summary] = [join(folder, 'output'), join(folder, 'summary')];
  writeFileSync(output, ''); writeFileSync(summary, '');
  const result = spawnSync(process.execPath, [join(HERE, 'tested-before.mjs')], { cwd: folder, encoding: 'utf8',
    env: { ...process.env, PATH: answers === null ? '' : process.env.PATH, Path: undefined, GITHUB_REPOSITORY: OURS, GITHUB_REF_NAME: 'master', GITHUB_SHA: LANDED,
      GITHUB_RUN_ATTEMPT: '1', GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, ...env } });
  return { status: result.status, output: readFileSync(output, 'utf8'), summary: readFileSync(summary, 'utf8') };
}

test('when GitHub cannot be asked, the step passes and every job runs', (t) => {
  const { status, output, summary } = started(t);
  assert.deepEqual({ status, output }, { status: 0, output: 'tested_before=false\nrun=\n' });
  assert.match(summary, /^Every job runs: it could not be told: /u);
});

test('a run asked for a second time says so without asking anything', (t) => {
  const { status, output, summary } = started(t, { env: { GITHUB_RUN_ATTEMPT: '2' } });
  assert.deepEqual({ status, output }, { status: 0, output: 'tested_before=false\nrun=\n' });
  assert.match(summary, /asked for a second time/u);
});

test('the workflow asks with the event\'s own names, and a script that does not start is a no', () => {
  const scope = WORKFLOW.slice(WORKFLOW.indexOf('\n  changes:\n'), WORKFLOW.indexOf('\n  audit:\n'));
  assert.ok(scope.includes('        run: node .github/scripts/tested-before.mjs || echo "tested_before=false" >> "$GITHUB_OUTPUT"\n'));
  assert.ok(scope.includes('          GH_TOKEN: ${{ github.token }}\n'));
  // Without one of these GitHub gives no answer and every landing is run whole, with nobody the wiser. More than these the job does not get.
  const [, rights] = /\n {4}permissions:\n((?: {6}[^\n]*\n)+)/u.exec(scope);
  assert.deepEqual(rights.split('\n').map((line) => line.trim()).filter((line) => line !== '' && !line.startsWith('#')),
    ['contents: read', 'actions: read', 'pull-requests: read']);
  // The name of a step is the whole receipt: the tree of the commit that every job of the run checks out, as the rule reads it.
  assert.ok(scope.includes('    name: Change scope\n'));
  assert.ok(scope.includes("        run: echo \"sha=$(git rev-parse 'HEAD^{tree}')\" >> \"$GITHUB_OUTPUT\"\n"));
  const [, template] = /^      - name: (This run tests .*)$/mu.exec(scope);
  const filled = (name) => [{ name: 'Change scope', steps: [{ name, conclusion: 'success' }] }];
  assert.deepEqual(treesNamed(filled(template.replace('${{ steps.tree.outputs.sha }}', TREE))), [TREE]);
  assert.deepEqual(treesNamed(filled(template.replace('${{ steps.tree.outputs.sha }}', ''))), []);
  assert.deepEqual(treesNamed(filled(template)), []);
  assert.doesNotMatch(WORKFLOW, /^\s+(?:ref|repository): /mu, 'a job that checks out something else than the run\'s own commit');
});
