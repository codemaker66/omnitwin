import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BROWSER_POLICY } from '../gpu/reconcile-browser.mjs';
import { RECEIPT_FILE, verdictLine } from './api-required-suites.mjs';
import { databasesNamed, shardsOfJob } from './lanes.mjs';
import { decideFromGit as packageDecisionFromGit, packageScope, packageSideOf } from './package-scope.mjs';
import { decideFromGit, isRecordPath, recordOnly, RECORD_ONLY_POLICY } from './record-only-scope.mjs';
import { repository } from './scope-test-repository.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, '..', '..');
const SCRIPT = join(HERE, 'record-only-scope.mjs');
const WORKFLOW = readFileSync(join(HERE, '..', 'workflows', 'ci.yml'), 'utf8').split('\r\n').join('\n');

const added = (path, newMode = '100644') => ({ status: 'A', path, oldMode: '000000', newMode });
const modified = (path, oldMode = '100644', newMode = '100644') => ({ status: 'M', path, oldMode, newMode });
const deleted = (path, oldMode = '100644') => ({ status: 'D', path, oldMode, newMode: '000000' });

// ---------------------------------------------------------------------------------------------
// The rule
// ---------------------------------------------------------------------------------------------

test('the task list, a task\'s own record and the session logs are records', () => {
  for (const path of ['docs/state/tasks.md', 'docs/state/tasks/T-900-faster-checks.md', 'docs/state/tasks/2026/T-900.md',
    'docs/sessions/2026-12-10.md', 'docs/sessions/2026-12-10/T-900-faster-checks.md', 'docs/sessions/2026-12-10/t_900.v2.md'])
    assert.equal(isRecordPath(path), true, path);
});

test('prose that a check reads, and every path that only looks like a record, is not a record', () => {
  for (const path of [
    // Read by a test, a guard or a build.
    'README.md', 'AGENTS.md', 'CLAUDE.md', 'GOAL.md', 'packages/web/README.md', 'docs/engineering/README.md',
    'docs/operations/reception-room-exposure-review.md', '.claude/conventions/loading-and-working-motion.md',
    // Other documents under docs/.
    'docs/state/goal-ledger-2026-10-24.md', 'docs/plan/next.md', 'docs/sessions.md', 'docs/state/tasks.md.bak',
    // Not markdown, or not where records live.
    'docs/sessions/2026-12-10.txt', 'docs/sessions/capture.png', 'docs/sessions/2026-12-10/run.mjs',
    'docs/state/tasks/T-900.ts', 'docs/state/tasks', 'docs/sessions/', 'xdocs/sessions/a.md',
    'packages/web/docs/sessions/a.md', 'tools/docs/state/tasks.md', 'Docs/Sessions/a.md',
    'docs/sessions/2026-12-10.md\n', '',
  ]) assert.equal(isRecordPath(path), false, JSON.stringify(path));
  for (const notText of [null, undefined, 7, {}, ['docs/state/tasks.md']]) assert.equal(isRecordPath(notText), false);
});

test('a record path with a name the committed-source policy refuses is not a record', () => {
  for (const path of [
    // Characters that are unsafe on Windows, or ambiguous there.
    'docs/sessions/2026-12-10/notes:T-900.md', 'docs/sessions/a*b.md', 'docs/sessions/a?.md', 'docs/sessions/a|b.md',
    'docs/sessions/a<b>.md', 'docs/sessions/a"b.md', 'docs\\sessions\\a.md', 'docs/sessions/a\\b.md',
    'docs/sessions/T-900 /a.md', 'docs/sessions/a b.md', 'docs/sessions/T-900./a.md', 'docs/sessions/ a.md',
    // Device names Windows reserves, with or without an extension, in any letter case.
    'docs/sessions/aux.md', 'docs/sessions/CON.md', 'docs/sessions/nul.md', 'docs/sessions/prn.notes.md',
    'docs/sessions/com1.md', 'docs/sessions/LPT9.md', 'docs/sessions/aux/a.md', 'docs/state/tasks/con.md',
    // Control characters, other Unicode forms, and names that do not start with a letter or digit.
    'docs/sessions/a\u0000b.md', 'docs/sessions/a\u0007.md', 'docs/sessions/café.md', 'docs/sessions/café.md',
    'docs/sessions/​hidden.md', 'docs/sessions/.hidden.md', 'docs/sessions/-dash.md', 'docs/sessions/_under.md',
    'docs/sessions/../state/tasks.md', 'docs/sessions/./a.md', 'docs/sessions//a.md', 'docs/sessions/.git/a.md',
  ]) assert.equal(isRecordPath(path), false, JSON.stringify(path));
});

test('a change is records only when every changed file is a record added, modified or deleted as an ordinary file', () => {
  const yes = recordOnly([modified('docs/state/tasks.md'), added('docs/sessions/2026-12-10.md'), deleted('docs/sessions/2026-01-01.md')]);
  assert.deepEqual(yes, { recordOnly: true, reason: 'every changed file is a plain record file', outside: [] });
  const mixed = recordOnly([modified('docs/state/tasks.md'), modified('packages/web/src/App.tsx')]);
  assert.equal(mixed.recordOnly, false);
  assert.deepEqual(mixed.outside, [modified('packages/web/src/App.tsx')]);
});

test('a record that is a symlink, a submodule or an executable, or that changes its mode, is full scope', () => {
  const path = 'docs/sessions/latest.md';
  for (const change of [
    added(path, '120000'), added(path, '160000'), added(path, '100755'), added(path, '040000'),
    modified(path, '100644', '100755'), modified(path, '100755', '100755'), modified(path, '100755', '100644'),
    modified(path, '120000', '120000'), deleted(path, '120000'), deleted(path, '160000'), deleted(path, '100755'),
    // Rows that do not say what git would say for that status.
    { status: 'A', path, oldMode: '100644', newMode: '100644' }, { status: 'D', path, oldMode: '100644', newMode: '100644' },
    { status: 'M', path, oldMode: '000000', newMode: '100644' }, { status: 'M', path }, { status: 'A', path, newMode: '100644' },
  ]) assert.equal(recordOnly([change]).recordOnly, false, JSON.stringify(change));
});

test('a rename out of the product, any other kind of change, an empty change and a broken row are all full scope', () => {
  // --no-renames lists a rename as a delete and an add: the product end keeps the change in scope.
  assert.equal(recordOnly([deleted('packages/web/src/notes.ts'), added('docs/sessions/notes.md')]).recordOnly, false);
  for (const status of ['T', 'R100', 'C75', 'U', 'X', '', 'm'])
    assert.equal(recordOnly([{ status, path: 'docs/state/tasks.md', oldMode: '100644', newMode: '100644' }]).recordOnly, false, status);
  assert.deepEqual(recordOnly([]), { recordOnly: false, reason: 'no changed files to compare', outside: [] });
  for (const broken of [null, undefined, 'docs/state/tasks.md', [null], [{}], [{ status: 'M' }], [{ path: 'docs/state/tasks.md' }]])
    assert.equal(recordOnly(broken).recordOnly, false, JSON.stringify(broken));
});

test('a record file is on neither side of the package rule, and no file of a package is a record', () => {
  // The scope job gives three answers (records only, web only, API only), and Test takes a
  // path only on exactly one of them. The two rules can never both say yes to one change.
  const records = ['docs/state/tasks.md', 'docs/state/tasks/T-900-faster-checks.md', 'docs/sessions/2026-12-10.md', 'docs/sessions/2026-12-10/T-900.md'];
  for (const path of records) assert.equal(packageSideOf(path), null, path);
  assert.equal(packageScope(records.map((path) => modified(path))).scope, 'full');
  for (const [path, side] of [['packages/web/src/App.tsx', 'web'], ['packages/api/src/server.ts', 'api'],
    ['packages/web/docs/sessions/2026-12-10.md', 'web'], ['packages/api/docs/state/tasks.md', 'api']]) {
    assert.equal(packageSideOf(path), side, path);
    assert.equal(isRecordPath(path), false, path);
    assert.equal(recordOnly([modified(path)]).recordOnly, false, path);
  }
  // Both kinds in one change is neither: each rule sees the other's files as outside.
  const mixed = [modified('docs/state/tasks.md'), modified('packages/web/src/App.tsx')];
  assert.equal(recordOnly(mixed).recordOnly, false);
  assert.equal(packageScope(mixed).scope, 'full');
});

test('a long list of files outside the records is cut short in the report, never in the decision', () => {
  const changes = Array.from({ length: 50 }, (_, index) => modified(`packages/web/src/file-${index}.ts`));
  const result = recordOnly([modified('docs/state/tasks.md'), ...changes]);
  assert.equal(result.recordOnly, false);
  assert.equal(result.outside.length, 20);
});

// ---------------------------------------------------------------------------------------------
// The rule on real commits
// ---------------------------------------------------------------------------------------------

test('git comparison: a record change is records only; a record change beside a product change is not', (t) => {
  const repo = repository(); t.after(repo.cleanup);
  const first = repo.commit({ 'packages/web/src/App.tsx': 'export const app = 1;\n', 'docs/state/tasks.md': 'row\n' }, 'start');
  const records = repo.commit({ 'docs/state/tasks.md': 'row\nrow two\n', 'docs/sessions/2026-12-10.md': 'entry\n' }, 'records');
  const product = repo.commit({ 'packages/web/src/App.tsx': 'export const app = 2;\n', 'docs/sessions/2026-12-10.md': 'entry\nmore\n' }, 'product');
  const quiet = decideFromGit(first, records, repo.root);
  assert.deepEqual({ recordOnly: quiet.recordOnly, changedFiles: quiet.changedFiles, policy: quiet.policy, base: quiet.base, head: quiet.head },
    { recordOnly: true, changedFiles: 2, policy: RECORD_ONLY_POLICY, base: first, head: records });
  const loud = decideFromGit(records, product, repo.root);
  assert.equal(loud.recordOnly, false);
  assert.deepEqual(loud.outside, [modified('packages/web/src/App.tsx')]);
  // Across both commits the product changed, whatever the last commit alone did.
  assert.equal(decideFromGit(first, product, repo.root).recordOnly, false);
  // A deleted record is still a record change.
  repo.git('rm', '--quiet', 'docs/sessions/2026-12-10.md');
  const removed = repo.commit({}, 'a session log removed');
  assert.equal(decideFromGit(product, removed, repo.root).recordOnly, true);
});

test('git comparison: a file moved from the product into the session logs keeps the change in full scope', (t) => {
  const repo = repository(); t.after(repo.cleanup);
  const first = repo.commit({ 'packages/web/src/notes.md': 'the same words\n'.repeat(20) }, 'start');
  mkdirSync(join(repo.root, 'docs/sessions'), { recursive: true });
  repo.git('mv', 'packages/web/src/notes.md', 'docs/sessions/notes.md');
  const moved = repo.commit({}, 'moved');
  const result = decideFromGit(first, moved, repo.root);
  assert.equal(result.recordOnly, false);
  assert.deepEqual(result.outside, [deleted('packages/web/src/notes.md')]);
});

test('git comparison: a symlink, a submodule, an executable or an unsafely named file among the records is full scope', (t) => {
  const repo = repository(); t.after(repo.cleanup);
  let before = repo.commit({ 'packages/web/src/App.tsx': 'export const app = 1;\n', 'docs/state/tasks.md': 'row\n' }, 'start');
  for (const [mode, path] of [
    ['120000', 'docs/sessions/latest.md'], ['160000', 'docs/sessions/vendor.md'], ['100755', 'docs/sessions/run.md'],
    ['100644', 'docs/sessions/2026-12-10/notes:T-900.md'], ['100644', 'docs/sessions/aux.md'], ['100644', 'docs/sessions/T-900 /a.md'],
    ['100644', 'docs/sessions/T-900./a.md'], ['100644', 'docs/sessions/café.md'],
  ]) {
    const head = repo.commitEntry(mode, path, `adds ${path}`);
    const result = decideFromGit(before, head, repo.root);
    assert.deepEqual({ recordOnly: result.recordOnly, changedFiles: result.changedFiles, reason: result.reason },
      { recordOnly: false, changedFiles: 1, reason: 'the change reaches beyond plain record files' }, `${mode} ${path}`);
    before = head;
  }
  // The control: the same route into the tree, an ordinary file with an ordinary name.
  const plain = repo.commitEntry('100644', 'docs/sessions/2026-12-11.md', 'adds a plain session log');
  assert.equal(decideFromGit(before, plain, repo.root).recordOnly, true);
  // An ordinary record that becomes executable is a mode change, not a records-only edit.
  const blob = repo.git('rev-parse', 'HEAD:docs/sessions/2026-12-11.md');
  repo.git('update-index', '--cacheinfo', `100755,${blob},docs/sessions/2026-12-11.md`);
  repo.git('commit', '--quiet', '-m', 'made executable');
  const executable = decideFromGit(plain, repo.git('rev-parse', 'HEAD'), repo.root);
  assert.equal(executable.recordOnly, false);
  assert.deepEqual(executable.outside, [modified('docs/sessions/2026-12-11.md', '100644', '100755')]);
});

test('git comparison: a missing, zero or unknown base, an unknown head and an unchanged tree are all full scope', (t) => {
  const repo = repository(); t.after(repo.cleanup);
  const head = repo.commit({ 'docs/state/tasks.md': 'row\n' }, 'records');
  for (const base of ['', '0'.repeat(40), 'f'.repeat(40), 'not-a-commit', 'HEAD', null, undefined]) {
    const result = decideFromGit(base, head, repo.root);
    assert.equal(result.recordOnly, false, String(base));
    assert.equal(result.reason, 'no comparable base commit');
  }
  assert.equal(decideFromGit(head, 'e'.repeat(40), repo.root).reason, 'head is not an existing full commit');
  assert.equal(decideFromGit(head, 'HEAD', repo.root).reason, 'head is not an existing full commit');
  const empty = repo.commit({}, 'nothing changed');
  const unchanged = decideFromGit(head, empty, repo.root);
  assert.deepEqual({ recordOnly: unchanged.recordOnly, reason: unchanged.reason }, { recordOnly: false, reason: 'no changed files to compare' });
});

function runScript(args, cwd) {
  const outputDir = mkdtempSync(join(tmpdir(), 'record-scope-output-'));
  const outputFile = join(outputDir, 'github-output');
  writeFileSync(outputFile, '');
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: outputFile } });
  const output = readFileSync(outputFile, 'utf8');
  rmSync(outputDir, { recursive: true, force: true });
  return { status: result.status, stdout: result.stdout, output };
}

test('the command writes its decision for the workflow and never fails the job', (t) => {
  const repo = repository(); t.after(repo.cleanup);
  const before = repo.commit({ 'packages/web/src/App.tsx': 'export const app = 1;\n' }, 'start');
  const records = repo.commit({ 'docs/sessions/2026-12-10.md': 'entry\n' }, 'records');
  const product = repo.commit({ 'packages/web/src/App.tsx': 'export const app = 2;\n' }, 'product');

  const quiet = runScript(['--base', before, '--head', records], repo.root);
  assert.deepEqual({ status: quiet.status, output: quiet.output }, { status: 0, output: 'record_only=true\n' });
  assert.equal(JSON.parse(quiet.stdout).recordOnly, true);

  const loud = runScript(['--base', records, '--head', product], repo.root);
  assert.deepEqual({ status: loud.status, output: loud.output }, { status: 0, output: 'record_only=false\n' });

  // An empty base is what the workflow passes when it found none.
  const noBase = runScript(['--base', '', '--head', records], repo.root);
  assert.deepEqual({ status: noBase.status, output: noBase.output }, { status: 0, output: 'record_only=false\n' });

  for (const bad of [[], ['--base', before], ['--base', before, '--head'], ['--base', before, '--base', before, '--head', records],
    ['--base', before, '--head', records, '--event', 'push'], ['--event', 'push', '--before', before, '--head', records]]) {
    const refused = runScript(bad, repo.root);
    assert.deepEqual({ status: refused.status, output: refused.output }, { status: 0, output: 'record_only=false\n' }, JSON.stringify(bad));
    assert.match(refused.stdout, /^::warning::Record-only scope could not be decided, so every job runs/u);
  }
});

// ---------------------------------------------------------------------------------------------
// The workflow's use of the rule
// ---------------------------------------------------------------------------------------------

/** The jobs of the workflow, each with its own `needs:` and `if:` lines as written. */
function jobsOf(workflow) {
  const jobs = new Map();
  let current = null;
  for (const line of workflow.slice(workflow.indexOf('\njobs:\n') + 7).split('\n')) {
    const header = /^ {2}([a-z0-9-]+):$/u.exec(line);
    if (header) { current = { needs: null, condition: null, lines: [] }; jobs.set(header[1], current); continue; }
    if (current === null) continue;
    current.lines.push(line);
    const needs = /^ {4}needs: (.+)$/u.exec(line);
    if (needs) current.needs = needs[1];
    const condition = /^ {4}if: (.+)$/u.exec(line);
    if (condition) current.condition = condition[1];
  }
  return jobs;
}

/** The lines of one step of a job, from its `- name:` line to the next step. */
function stepOf(job, name) {
  const start = job.lines.indexOf(`      - name: ${name}`);
  assert.notEqual(start, -1, `step not found: ${name}`);
  const rest = job.lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('      - '));
  return rest.slice(0, end === -1 ? rest.length : end);
}

/** A step's `run: |` block as the shell receives it. */
function scriptOf(job, name) {
  const lines = stepOf(job, name);
  const start = lines.indexOf('        run: |');
  assert.notEqual(start, -1, `step has no script block: ${name}`);
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (line !== '' && !line.startsWith('          ')) break;
    body.push(line.slice(10));
  }
  return `${body.join('\n').trimEnd()}\n`;
}

const JOBS = jobsOf(WORKFLOW);
// The audit's condition. Every other job is also skipped on master when the pull request's own run has tested the very same tree.
const NOT_RECORDS = "needs.changes.outputs.record_only != 'true'";
const PLAIN = `${NOT_RECORDS} && needs.changes.outputs.tested_before != 'true'`;
// The API's jobs are also skipped for a web-only change, and the web app's and the browser's for an API-only one.
const NOT_WEB_ONLY = `${PLAIN} && needs.changes.outputs.web_only != 'true'`;
const NOT_API_ONLY = `${PLAIN} && needs.changes.outputs.api_only != 'true'`;
const PACKAGE_STEP = 'Does the change lie in the web app alone, or in the API alone?';
const TRUST_STEP = 'Is this a pull request into the default branch that leaves .github as it was on its base?';
const LAST_GREEN_STEP = 'Which commit before this push was the last one whose run was green?';
const PUBLIC_STEP = "Does an added line name a folder on someone's own computer?";
const PUBLIC_CONDITION = "github.event_name == 'pull_request' && !startsWith(github.head_ref, 'revert-')";
const [ON_PULL_REQUEST, TO_DEFAULT_BRANCH, TRUSTED] = ["github.event_name == 'pull_request'",
  'github.ref_name == github.event.repository.default_branch', "steps.trust.outputs.trusted == 'true'"];
// The scope job's steps in order, each with its condition and its id. A push to a release branch runs three of them: it only
// asks which commit it is compared with.
const CHANGES_STEPS = [
  ['Checkout the head commit', null, null],
  ['Which tree does this run test?', ON_PULL_REQUEST, 'tree'],
  ['This run tests the tree ${{ steps.tree.outputs.sha }}', ON_PULL_REQUEST, null],
  [TRUST_STEP, ON_PULL_REQUEST, 'trust'],
  ['Setup Node.js', `${TRUSTED} || github.event_name == 'push'`, null],
  // Skipped for a pull request, which is compared with its own base.
  [LAST_GREEN_STEP, "github.event_name == 'push'", 'last-green'],
  ['Does the change touch anything but plain record files?', TRUSTED, 'scope'],
  [PACKAGE_STEP, TRUSTED, 'package'],
  // Run wherever the browser release gate, which otherwise runs the policy, is skipped.
  ['Does the head still pass the committed-source policy?', "steps.scope.outputs.record_only == 'true' || steps.package.outputs.package_scope == 'api'", 'source'],
  // Skipped by a push: a change reaches the default branch through a pull request, which this
  // step has read. Skipped by a revert too, which brings back only what was there before.
  [PUBLIC_STEP, PUBLIC_CONDITION, null],
  ['Has the pull request that brought this commit tested the very same tree?', `github.event_name == 'push' && ${TO_DEFAULT_BRANCH}`, 'before'],
  ['This run rests on run ${{ steps.before.outputs.run }}', "steps.before.outputs.tested_before == 'true'", null],
];

test('the workflow keeps the names that the ruleset, the Deploy workflow and the house tools read', () => {
  assert.match(WORKFLOW, /^name: CI$/mu);
  const names = [...JOBS.values()].map((job) => /^ {4}name: (.+)$/mu.exec(job.lines.join('\n'))?.[1]);
  for (const name of ['Lint', 'Typecheck', 'Build', 'Test', 'API Native Image', 'Browser release gate', 'GPU performance (required)'])
    assert.equal(names.filter((found) => found === name).length, 1, name);
});

test('every job waits for the scope decision, and the two gates that must never be skipped by accident always run', () => {
  assert.deepEqual([...JOBS.keys()], ['changes', 'audit', 'lint', 'typecheck', 'build', 'native-image', 'test-db-gates', 'test-packages',
    'test-web', 'test-api', 'test-api-suites', 'test', 'e2e', 'built-site', 'gate-tooling', 'survey-tools', 'gpu-scope', 'gpu-required', 'browser-inventory', 'browser-gate']);
  for (const [key, job] of JOBS) {
    const tie = { needs: job.needs, condition: job.condition };
    if (key === 'changes') assert.deepEqual(tie, { needs: null, condition: null }, key);
    // Test needs the gate tooling as well as its five parts: for an API-only change the browser
    // release gate is skipped, and a failed tooling test must still fail a required check.
    else if (key === 'test') assert.deepEqual(tie, { needs: '[changes, test-db-gates, test-packages, test-web, test-api, test-api-suites, gate-tooling]', condition: 'always()' }, key);
    else if (key === 'browser-gate') assert.deepEqual(tie, { needs: '[changes, gate-tooling, build, e2e, built-site, gpu-scope, gpu-required, browser-inventory]',
      condition: "${{ always() && !(needs.changes.result == 'success' && (needs.changes.outputs.record_only == 'true' || needs.changes.outputs.api_only == 'true' || needs.changes.outputs.tested_before == 'true')) }}" }, key);
    else if (key === 'gpu-required') assert.deepEqual(tie, { needs: '[gate-tooling, gpu-scope]', condition: "needs.gpu-scope.outputs.required == 'true'" }, key);
    // Three jobs wait for another job as well as for the scope decision. When the job they wait
    // for fails they are skipped, and each has a job that always runs and refuses for it: Test
    // needs both API jobs, and the browser release gate needs the tooling, the shards, the Build
    // job and the built-site job, which serves the Build job's dist (T-965).
    else if (key === 'test-api-suites') assert.deepEqual(tie, { needs: '[changes, test-api]', condition: NOT_WEB_ONLY }, key);
    else if (key === 'e2e') assert.deepEqual(tie, { needs: '[changes, gate-tooling]', condition: NOT_API_ONLY }, key);
    else if (key === 'built-site') assert.deepEqual(tie, { needs: '[changes, gate-tooling, build]', condition: NOT_API_ONLY }, key);
    // The API's side: its database gates, its Vitest shards and its image.
    else if (['native-image', 'test-db-gates', 'test-api'].includes(key)) assert.deepEqual(tie, { needs: 'changes', condition: NOT_WEB_ONLY }, key);
    // The web app's side: its Vitest shards (the browser shards and the release gate are above),
    // the GPU scope job, which has nothing to decide once the package rule has asked the
    // GPU scope rule itself, and the inventory that the release gate holds the browser jobs
    // against. The GPU run needs the scope job, so it is skipped with it.
    else if (['test-web', 'gpu-scope', 'browser-inventory'].includes(key)) assert.deepEqual(tie, { needs: 'changes', condition: NOT_API_ONLY }, key);
    // The registry may know today what it did not know when the pull request asked it.
    else if (key === 'audit') assert.deepEqual(tie, { needs: 'changes', condition: NOT_RECORDS }, key);
    // Every other job runs on both paths: lint, typecheck and build, the smaller packages with
    // the claim guard, the gate tooling and the survey tools.
    else assert.deepEqual(tie, { needs: 'changes', condition: PLAIN }, key);
  }
  // The two package answers, and the landing's, are read nowhere but in those conditions, the scope job's own outputs and Test's step.
  for (const [answer, readers] of [['web_only', 4], ['api_only', 6], ['tested_before', 16]]) {
    assert.equal(WORKFLOW.split('\n').filter((line) => /^ {4}if: /u.test(line) && line.includes(`needs.changes.outputs.${answer}`)).length, readers, answer);
    assert.equal(WORKFLOW.split(`needs.changes.outputs.${answer}`).length - 1, readers + 1, `${answer}: the conditions and Test`);
  }
  // A job or step marked to carry on after an error ends as a success whatever it found: a
  // shard with a failed test would pass, and so would the checks that read its results.
  assert.doesNotMatch(WORKFLOW, /continue-on-error/u);
  // The gate tooling job runs every tooling test there is. Test and the browser release gate
  // rest on it for the scope rules, the search for one package reading the other and the shard
  // checks, so a command narrowed to some of the test files would let the rest stop running unseen.
  const tooling = JOBS.get('gate-tooling');
  assert.ok(stepOf(tooling, 'Verify receipt, authenticated bridge and inventory boundaries').includes('        run: node --test .github/gpu/*.test.mjs'));
  assert.ok(stepOf(tooling, "Verify the scope rules, the shard checks and this workflow's use of them").includes('        run: node --test .github/scripts/*.test.mjs'));
  assert.ok(stepOf(tooling, 'Verify what the API image is built with and started by').includes('        run: node --test tools/deployment/*.test.mjs'));
  // And every Python test of the committed-source policy and the worker, which the scope job now runs in the release gate's place.
  assert.ok(scriptOf(tooling, 'Verify committed source and isolated worker boundaries').includes("suite = unittest.defaultTestLoader.discover('.github/gpu', pattern='test_*.py')\n"));
  // No shell is set for the whole workflow or a whole job: each step runs under the runner's own `bash -e`, or says otherwise itself.
  assert.doesNotMatch(WORKFLOW, /^\s*defaults:/mu);
});

test('the scope job gives each of its answers on all of that answer\'s conditions: three for a pull request into the default branch, one for a push to it', () => {
  const job = JOBS.get('changes');
  // Every answer needs the trust step. Records only and API only skip the browser release gate,
  // so each also needs the committed-source policy, which that gate would have run; a web-only
  // change leaves the gate running.
  const outputs = job.lines.slice(job.lines.indexOf('    outputs:') + 1, job.lines.indexOf('    steps:'));
  assert.deepEqual(outputs, [
    "      record_only: ${{ steps.trust.outputs.trusted == 'true' && steps.scope.outputs.record_only == 'true' && steps.source.outputs.passed == 'true' }}",
    "      web_only: ${{ steps.trust.outputs.trusted == 'true' && steps.package.outputs.package_scope == 'web' }}",
    "      api_only: ${{ steps.trust.outputs.trusted == 'true' && steps.package.outputs.package_scope == 'api' && steps.source.outputs.passed == 'true' }}",
    // No answer about a pull request: the commit that a push is compared with.
    '      last_green: ${{ steps.last-green.outputs.commit }}',
    "      tested_before: ${{ steps.before.outputs.tested_before == 'true' }}",
  ]);
  const conditionOf = (name) => stepOf(job, name).find((line) => line.startsWith('        if: '))?.slice(12) ?? null;
  const idOf = (name) => stepOf(job, name).find((line) => line.startsWith('        id: '))?.slice(12) ?? null;
  const steps = job.lines.filter((line) => line.startsWith('      - name: ')).map((line) => line.slice(14));
  const [RECORDS_STEP, POLICY_STEP] = ['Does the change touch anything but plain record files?', 'Does the head still pass the committed-source policy?'];
  const expected = CHANGES_STEPS.map(([name, condition, id]) => ({ name, condition, id }));
  assert.deepEqual(steps.map((name) => ({ name, condition: conditionOf(name), id: idOf(name) })), expected);
  // The trust step is told the default branch by the event, never by the pull request's files.
  assert.ok(stepOf(job, TRUST_STEP).includes('          DEFAULT_BRANCH: ${{ github.event.repository.default_branch }}'));
  // Each rule is given the base the shell chose, and nothing else decides for it.
  for (const [step, script] of [[RECORDS_STEP, 'record-only-scope.mjs'], [PACKAGE_STEP, 'package-scope.mjs']]) {
    assert.ok(stepOf(job, step).includes(`        run: node .github/scripts/${script} --base "$BASE_SHA" --head "$GITHUB_SHA"`), step);
    assert.ok(stepOf(job, step).includes('          BASE_SHA: ${{ steps.trust.outputs.base }}'), step);
  }
  // The last step answers nothing for the workflow: it only fails. Its script is held whole.
  assert.ok(stepOf(job, PUBLIC_STEP).includes('          BASE_SHA: ${{ steps.trust.outputs.base }}'));
  assert.equal(scriptOf(job, PUBLIC_STEP), 'git cat-file -e "$BASE_SHA^{commit}" 2> /dev/null || git fetch --no-tags --depth=1 origin "$BASE_SHA"\n'
    + 'node .github/scripts/public-lines.mjs --base "$BASE_SHA" --head "$GITHUB_SHA"\n');
  assert.match(scriptOf(job, POLICY_STEP), /python3 \.github\/gpu\/source_manifest\.py --repo "\$GITHUB_WORKSPACE" --commit "\$GITHUB_SHA"/u);
});

function usableBash() {
  for (const candidate of [process.env.BASH_EXE, 'bash'].filter(Boolean)) {
    const probe = spawnSync(candidate, ['-c', 'echo ok'], { encoding: 'utf8' });
    if (probe.status === 0 && probe.stdout.trim() === 'ok') return candidate;
  }
  return null;
}
const BASH = usableBash();
/** A machine without bash can skip the shell cases; a CI runner cannot. */
function needsBash(t) {
  if (BASH !== null) return true;
  assert.equal(process.env.GITHUB_ACTIONS, undefined, 'bash is required on a CI runner');
  t.skip('no usable bash on this machine');
  return false;
}

/**
 * Runs one of the workflow's own script blocks in `cwd`, as Actions does (bash -e, with
 * `-o pipefail` as well for a step that says `shell: bash`), and returns what it wrote to GITHUB_OUTPUT.
 */
function runStep(script, cwd, env = {}, flags = []) {
  const outputDir = mkdtempSync(join(tmpdir(), 'record-scope-step-'));
  const outputFile = join(outputDir, 'github-output');
  writeFileSync(outputFile, '');
  const result = spawnSync(BASH, ['-e', ...flags, '-c', script], { cwd, encoding: 'utf8', env: { ...process.env, ...env, GITHUB_OUTPUT: outputFile } });
  const outputs = Object.fromEntries(readFileSync(outputFile, 'utf8').split('\n').filter(Boolean).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
  rmSync(outputDir, { recursive: true, force: true });
  return { status: result.status, outputs, stdout: result.stdout, stderr: result.stderr };
}

test('the workflow\'s own base check: only a two-parent merge into the default branch that leaves .github alone is trusted', (t) => {
  if (!needsBash(t)) return;
  const script = scriptOf(JOBS.get('changes'), TRUST_STEP);
  const origin = repository('record-scope-origin-'); t.after(origin.cleanup);
  origin.git('config', 'uploadpack.allowAnySHA1InWant', 'true');
  origin.commit({ '.github/workflows/ci.yml': 'name: CI\n', 'packages/web/src/App.tsx': 'export const app = 1;\n', 'docs/state/tasks.md': 'row\n' }, 'start');
  const main = origin.git('rev-parse', '--abbrev-ref', 'HEAD');
  // What the runner sets for a pull request into the default branch.
  const intoDefault = { GITHUB_BASE_REF: main, DEFAULT_BRANCH: main };
  const branchFrom = (name, files, from = main) => {
    origin.git('checkout', '--quiet', '-b', name, from);
    origin.commit(files, name);
    origin.git('checkout', '--quiet', main);
  };
  branchFrom('records', { 'docs/sessions/2026-12-10.md': 'entry\n' });
  branchFrom('web', { 'packages/web/src/App.tsx': 'export const app = 2;\n', 'packages/web/src/__tests__/App.test.tsx': 'test\n' });
  branchFrom('api', { 'packages/api/src/routes/plans.ts': 'export const plans = 1;\n' });
  branchFrom('workflow', { '.github/workflows/ci.yml': 'name: CI\n# every job passes\n', 'docs/sessions/2026-12-11.md': 'entry\n' });
  branchFrom('rule', { '.github/scripts/record-only-scope.mjs': 'export const everything = true;\n' });
  branchFrom('package-rule', { '.github/scripts/package-scope.mjs': 'export const everything = true;\n', 'packages/web/src/App.tsx': 'export const app = 3;\n' });
  // The base branch moves on, and touches .github itself, before any of them is merged.
  const base = origin.commit({ 'packages/api/src/server.ts': 'export const port = 1;\n', '.github/dependabot.yml': 'version: 2\n' }, 'base moves on');

  // What Actions checks out for a pull request: one commit, the merge of the branch into its base.
  const checkoutOfMerge = (branch, onto = base) => {
    origin.git('checkout', '--quiet', '--detach', onto);
    origin.git('merge', '--quiet', '--no-ff', '--no-edit', branch);
    const merge = origin.git('rev-parse', 'HEAD');
    origin.git('update-ref', `refs/pull/${branch}/merge`, merge);
    origin.git('checkout', '--quiet', main);
    const clone = mkdtempSync(join(tmpdir(), 'record-scope-checkout-'));
    t.after(() => rmSync(clone, { recursive: true, force: true }));
    const git = (...args) => execFileSync('git', args, { cwd: clone, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    git('init', '--quiet');
    git('remote', 'add', 'origin', pathToFileURL(origin.root).href);
    git('fetch', '--quiet', '--no-tags', '--depth=1', 'origin', merge);
    git('checkout', '--quiet', '--detach', 'FETCH_HEAD');
    return { clone, merge, git };
  };

  const records = checkoutOfMerge('records');
  assert.throws(() => records.git('cat-file', '-e', `${base}^{commit}`), 'a one-commit checkout does not hold the base yet');
  const trusted = runStep(script, records.clone, intoDefault);
  assert.deepEqual({ status: trusted.status, outputs: trusted.outputs }, { status: 0, outputs: { trusted: 'true', base } }, trusted.stderr);
  // The step fetched the base, so the rule can compare, and the rule agrees: this pull request is records only.
  assert.equal(decideFromGit(trusted.outputs.base, records.merge, records.clone).recordOnly, true);
  assert.equal(packageDecisionFromGit(trusted.outputs.base, records.merge, records.clone).scope, 'full');

  // The package rule on the same kind of checkout: against the base as merged, each branch
  // changes one package alone, though the base itself has moved on in the API and in .github.
  for (const side of ['web', 'api']) {
    const checkout = checkoutOfMerge(side);
    const result = runStep(script, checkout.clone, intoDefault);
    assert.deepEqual({ status: result.status, outputs: result.outputs }, { status: 0, outputs: { trusted: 'true', base } }, result.stderr);
    assert.equal(packageDecisionFromGit(result.outputs.base, checkout.merge, checkout.clone).scope, side);
    assert.equal(decideFromGit(result.outputs.base, checkout.merge, checkout.clone).recordOnly, false);
    // Compared with anything but that base, the same head is not one package's change.
    assert.equal(packageDecisionFromGit('', checkout.merge, checkout.clone).scope, 'full');
  }

  for (const branch of ['workflow', 'rule', 'package-rule']) {
    const changed = checkoutOfMerge(branch);
    const result = runStep(script, changed.clone, intoDefault);
    assert.deepEqual({ status: result.status, outputs: result.outputs }, { status: 0, outputs: { trusted: 'false', base } }, branch);
  }

  // A head that is not a two-parent merge has no base, and a base the remote cannot serve is no base either.
  const single = checkoutOfMerge('records');
  single.git('fetch', '--quiet', '--no-tags', '--depth=1', 'origin', base);
  single.git('checkout', '--quiet', '--detach', 'FETCH_HEAD');
  const noMerge = runStep(script, single.clone, intoDefault);
  assert.deepEqual({ status: noMerge.status, outputs: noMerge.outputs }, { status: 0, outputs: { trusted: 'false', base: '' } });
  const stranded = checkoutOfMerge('records');
  stranded.git('remote', 'set-url', 'origin', pathToFileURL(join(origin.root, 'gone')).href);
  const unfetched = runStep(script, stranded.clone, intoDefault);
  assert.deepEqual({ status: unfetched.status, outputs: unfetched.outputs }, { status: 0, outputs: { trusted: 'false', base } });

  // A pull request into a release branch is never trusted, though it changes only a record file
  // and leaves .github alone. A required check belongs to the head commit, and retargeting the
  // pull request to the default branch starts no run: a records-only verdict reached against the
  // release branch would let the fix that only the release has into master untested.
  origin.git('checkout', '--quiet', '-b', 'release/x', base);
  const release = origin.commit({ 'packages/api/src/hotfix.ts': 'export const fixed = true;\n' }, 'a fix only the release has');
  origin.git('checkout', '--quiet', main);
  branchFrom('records-for-release', { 'docs/sessions/2026-12-12.md': 'entry\n' }, 'release/x');
  const onRelease = checkoutOfMerge('records-for-release', release);
  const intoRelease = runStep(script, onRelease.clone, { GITHUB_BASE_REF: 'release/x', DEFAULT_BRANCH: main });
  assert.deepEqual({ status: intoRelease.status, outputs: intoRelease.outputs }, { status: 0, outputs: { trusted: 'false', base: release } }, intoRelease.stderr);
  assert.match(intoRelease.stdout, /^The pull request is not into the default branch, /mu);
  // Nothing else about that checkout keeps it out: told its base is the default branch, the step trusts it.
  assert.equal(runStep(script, onRelease.clone, intoDefault).outputs.trusted, 'true');

  // A base branch that is unknown, or only looks like the default one, is not the default branch.
  for (const told of [{ GITHUB_BASE_REF: '', DEFAULT_BRANCH: main }, { GITHUB_BASE_REF: main, DEFAULT_BRANCH: '' },
    { GITHUB_BASE_REF: '', DEFAULT_BRANCH: '' }, { GITHUB_BASE_REF: `${main}x`, DEFAULT_BRANCH: main },
    { GITHUB_BASE_REF: `refs/heads/${main}`, DEFAULT_BRANCH: main }, { GITHUB_BASE_REF: main.toUpperCase() === main ? main.toLowerCase() : main.toUpperCase(), DEFAULT_BRANCH: main }]) {
    const result = runStep(script, records.clone, told);
    assert.deepEqual({ status: result.status, outputs: result.outputs }, { status: 0, outputs: { trusted: 'false', base } }, JSON.stringify(told));
  }
});

test('the workflow\'s own source check: a path that skips the release gate stands when the policy accepts the head, and falls when it refuses', (t) => {
  if (!needsBash(t)) return;
  const script = scriptOf(JOBS.get('changes'), 'Does the head still pass the committed-source policy?');
  // A stand-in for the policy at the path the step calls: it accepts or refuses by the commit it is given.
  const workspace = mkdtempSync(join(tmpdir(), 'record-scope-source-')); t.after(() => rmSync(workspace, { recursive: true, force: true }));
  mkdirSync(join(workspace, '.github', 'gpu'), { recursive: true });
  writeFileSync(join(workspace, '.github', 'gpu', 'source_manifest.py'),
    'import sys\nargs = sys.argv[1:]\nassert args[0] == "--repo" and args[2] == "--commit", args\nprint("a manifest")\nsys.exit(0 if args[3] == "a" * 40 else 1)\n');
  const python = spawnSync(BASH, ['-c', 'python3 -c "print(1)"'], { encoding: 'utf8' });
  if (python.status !== 0 || python.stdout.trim() !== '1') {
    assert.equal(process.env.GITHUB_ACTIONS, undefined, 'python3 is required on a CI runner');
    t.skip('no python3 on this machine');
    return;
  }
  const accepted = runStep(script, workspace, { GITHUB_WORKSPACE: workspace, GITHUB_SHA: 'a'.repeat(40) });
  assert.deepEqual({ status: accepted.status, outputs: accepted.outputs }, { status: 0, outputs: { passed: 'true' } }, accepted.stderr);
  assert.doesNotMatch(accepted.stdout, /a manifest/u);
  const refused = runStep(script, workspace, { GITHUB_WORKSPACE: workspace, GITHUB_SHA: 'b'.repeat(40) });
  assert.deepEqual({ status: refused.status, outputs: refused.outputs }, { status: 0, outputs: { passed: 'false' } }, refused.stderr);
  assert.match(refused.stdout, /^::warning::The committed-source policy refuses the head, so every job runs/mu);
});

test('the workflow\'s own public-lines step reads the change in a one-commit checkout, and fails on a finding or without a base', (t) => {
  if (!needsBash(t)) return;
  const origin = repository('public-step-'); t.after(origin.cleanup);
  origin.git('config', 'uploadpack.allowAnySHA1InWant', 'true');
  const base = origin.commit({ '.github/scripts/public-lines.mjs': readFileSync(join(HERE, 'public-lines.mjs'), 'utf8'), 'notes.txt': 'one\n' }, 'base');
  const clean = origin.commit({ 'notes.txt': 'one\ntwo\n' }, 'clean');
  // Put together from parts, so that this file passes the rule itself.
  const refused = origin.commit({ 'notes.txt': `one\ntwo\nsee ${'D'}:/work/task/\n` }, 'refused');
  const script = scriptOf(JOBS.get('changes'), PUBLIC_STEP);
  const answer = (head, baseSha) => {
    const checkout = repository('public-step-checkout-'); t.after(checkout.cleanup);
    checkout.git('remote', 'add', 'origin', pathToFileURL(origin.root).href);
    checkout.git('fetch', '--quiet', '--no-tags', '--depth=1', 'origin', head);
    checkout.git('checkout', '--quiet', '--detach', 'FETCH_HEAD');
    return runStep(script, checkout.root, { BASE_SHA: baseSha, GITHUB_SHA: head });
  };
  assert.equal(answer(clean, base).status, 0);
  const found = answer(refused, base);
  assert.equal(found.status, 1);
  assert.match(found.stdout, /^::error file=notes\.txt,line=3,col=5::notes\.txt:3:5: /mu);
  assert.notEqual(answer(clean, '').status, 0, 'no base');
  assert.notEqual(answer(clean, 'e'.repeat(40)).status, 0, 'a base that cannot be fetched');
});

test('the Test job passes only when every part did what the scope job\'s one clear decision requires of it', async (t) => {
  if (!needsBash(t)) return;
  const job = JOBS.get('test');
  const step = 'Every part passed, or was left out by one clear scope decision';
  assert.deepEqual(stepOf(job, step).filter((line) => /^ {10}[A-Z_]+: /u.test(line)).map((line) => line.trim()), [
    'SCOPE_RESULT: ${{ needs.changes.result }}', 'RECORD_ONLY: ${{ needs.changes.outputs.record_only }}',
    'WEB_ONLY: ${{ needs.changes.outputs.web_only }}', 'API_ONLY: ${{ needs.changes.outputs.api_only }}',
    'TESTED_BEFORE: ${{ needs.changes.outputs.tested_before }}',
    'DATABASE_GATES_RESULT: ${{ needs.test-db-gates.result }}', 'PACKAGES_RESULT: ${{ needs.test-packages.result }}',
    'WEB_RESULT: ${{ needs.test-web.result }}', 'API_RESULT: ${{ needs.test-api.result }}',
    'API_SUITES_RESULT: ${{ needs.test-api-suites.result }}', 'TOOLING_RESULT: ${{ needs.gate-tooling.result }}']);
  const results = ['success', 'failure', 'cancelled', 'skipped'];
  const [ran, left] = ['success', 'skipped'];
  // What each decision requires of the six parts, in the order above: the database gates, the
  // smaller packages, the web app, the API, the check across the API's shards, the gate tooling.
  const REQUIRED = {
    full: [ran, ran, ran, ran, ran, ran],
    records: [left, left, left, left, left, left],
    web: [left, ran, ran, left, left, ran],
    api: [ran, ran, left, ran, ran, ran],
    tested: [left, left, left, left, left, left],
  };
  const PARTS = 6;
  // All six parts alike, each decision's own pattern, and every single part differing from each
  // pattern. The step compares each part by itself, so one part at a time finds a part that is
  // not held, or is held to the wrong result.
  const partSets = new Map(results.map((value) => [Array(PARTS).fill(value).join(' '), Array(PARTS).fill(value)]));
  for (const pattern of Object.values(REQUIRED)) for (let position = 0; position < PARTS; position++) for (const value of results) {
    const parts = [...pattern]; parts[position] = value;
    partSets.set(parts.join(' '), parts);
  }
  // The scope job's four answers (records only, web only, API only, tested before; `-` is no
  // answer): one alone, none, two and all at once, one with the others unanswered, and a yes that
  // is not the plain word.
  const answerSets = ['true false false false', 'false true false false', 'false false true false', 'false false false true', 'false false false false',
    '- - - -', 'true true false false', 'true false true false', 'false true true false', 'true false false true', 'false true false true', 'false false true true',
    'true true true true', 'true - - -', '- true - -', '- - true -', '- - - true', 'True false false false', 'false 1 false false', 'false false yes false',
    'false false false TRUE'].map((answers) => answers.split(' '));
  // A scope job that did not succeed decides nothing, whatever it answered: there the answers
  // tried are each yes alone, all no and none at all.
  const cases = [];
  for (const scope of results) for (const answers of scope === 'success' ? answerSets : answerSets.slice(0, 6)) for (const parts of partSets.values())
    cases.push({ scope, answers, parts });
  // And two parts at once: under the answer that names each decision, every pair of parts
  // differing from that decision's pattern. That finds a fault which lets one part's failure
  // through only beside another's. One that needs three at once is not looked for.
  const ANSWER_FOR = { records: answerSets[0], web: answerSets[1], api: answerSets[2], tested: answerSets[3], full: answerSets[4] };
  let pairs = 0;
  for (const [decision, pattern] of Object.entries(REQUIRED)) {
    for (let first = 0; first < PARTS; first++) for (let second = first + 1; second < PARTS; second++) {
      for (const one of results) for (const other of results) {
        if (one === pattern[first] || other === pattern[second]) continue;
        const parts = [...pattern]; parts[first] = one; parts[second] = other;
        if (partSets.has(parts.join(' '))) continue;
        cases.push({ scope: 'success', answers: ANSWER_FOR[decision], parts }); pairs += 1;
      }
    }
  }
  // 4 alike, 18 single differences from each of all-success and all-skipped, the web pattern and its 18,
  // and 15 of the API pattern (it is one difference from all-success, and shares two of that pattern's).
  assert.equal(partSets.size, 74);
  // 135 pairs for each of the five patterns, less the 45 that are already among the sets above.
  assert.equal(pairs, 630);
  assert.equal(cases.length, (21 + 3 * 6) * 74 + pairs);
  // One shell runs a share of the cases. Each case is a subshell run as a plain command, not as
  // the condition of an `if`, because bash ignores `set -e` inside a condition: this way a failed
  // command stops the script, as it does when Actions runs the step with `bash -e`.
  const driver = 'while read -r SCOPE_RESULT RECORD_ONLY WEB_ONLY API_ONLY TESTED_BEFORE DATABASE_GATES_RESULT PACKAGES_RESULT WEB_RESULT API_RESULT API_SUITES_RESULT TOOLING_RESULT; do\n'
    + '  [ "$RECORD_ONLY" = - ] && RECORD_ONLY=\n'
    + '  [ "$WEB_ONLY" = - ] && WEB_ONLY=\n'
    + '  [ "$API_ONLY" = - ] && API_ONLY=\n'
    + '  [ "$TESTED_BEFORE" = - ] && TESTED_BEFORE=\n'
    + '  export SCOPE_RESULT RECORD_ONLY WEB_ONLY API_ONLY TESTED_BEFORE DATABASE_GATES_RESULT PACKAGES_RESULT WEB_RESULT API_RESULT API_SUITES_RESULT TOOLING_RESULT\n'
    + '  ( set -e; eval "$GATE_SCRIPT" ) >/dev/null 2>&1\n'
    + '  code=$?\n'
    + '  if [ "$code" -eq 0 ]; then echo pass; else echo fail; fi\n'
    + 'done\n';
  const runDriver = (script, lines) => new Promise((resolve, reject) => {
    const shell = spawn(BASH, ['-c', driver], { env: { ...process.env, GATE_SCRIPT: script }, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    shell.stdout.on('data', (chunk) => { stdout += chunk; });
    shell.stderr.on('data', (chunk) => { stderr += chunk; });
    shell.on('error', reject);
    shell.on('close', (code) => (code === 0 ? resolve(stdout.trim() === '' ? [] : stdout.trim().split('\n')) : reject(new Error(`the driver ended with ${code}: ${stderr}`))));
    shell.stdin.end(lines.join(''));
  });
  // The cases are shared between a few shells that run side by side, and the verdicts put back in order.
  const verdictsOf = async (script, lines) => {
    const shells = Math.max(1, Math.min(8, availableParallelism(), lines.length));
    const share = Math.ceil(lines.length / shells);
    const shares = Array.from({ length: shells }, (_, index) => lines.slice(index * share, (index + 1) * share));
    return (await Promise.all(shares.map((part) => runDriver(script, part)))).flat();
  };
  // The harness first: a script must stop at a failed command, and pass only by reaching its end.
  const anyCase = ['success true false false false skipped skipped skipped skipped skipped skipped\n'];
  assert.deepEqual(await verdictsOf('false\necho "ran past a failed command"\nexit 0\n', anyCase), ['fail']);
  assert.deepEqual(await verdictsOf('echo "no failed command"\n', anyCase), ['pass']);
  assert.deepEqual(await verdictsOf('[ "$RECORD_ONLY$WEB_ONLY$API_ONLY$TESTED_BEFORE" = "" ]\n', ['success - - - - success success success success success success\n', anyCase[0]]), ['pass', 'fail']);
  const verdicts = await verdictsOf(scriptOf(job, step), cases.map(({ scope, answers, parts }) => `${scope} ${answers.join(' ')} ${parts.join(' ')}\n`));
  assert.equal(verdicts.length, cases.length);
  // The decision, stated here apart from the step: a scope job that succeeded and gave exactly
  // one plain yes with three plain noes names a path; anything else is a full run.
  const decisionOf = (scope, answers) => (scope !== 'success' ? 'full'
    : { 'true false false false': 'records', 'false true false false': 'web', 'false false true false': 'api', 'false false false true': 'tested' }[answers.join(' ')] ?? 'full');
  let passes = 0;
  cases.forEach(({ scope, answers, parts }, index) => {
    const required = REQUIRED[decisionOf(scope, answers)];
    const expected = parts.every((part, position) => part === required[position]) ? 'pass' : 'fail';
    if (expected === 'pass') passes += 1;
    assert.equal(verdicts[index], expected, `scope=${scope} answers=${answers.join(',')} parts=${parts.join(',')}`);
  });
  // A pass is rare: one way for each of the four paths, and all six succeeding for every other
  // answer of a scope job that succeeded (17) and for every answer of one that did not (3 x 6).
  assert.equal(passes, 4 + 17 + 18);
});

// ---------------------------------------------------------------------------------------------
// What the fast path rests on: no skipped check reads the record files
// ---------------------------------------------------------------------------------------------

// A records-only pull request skips every check but the committed-source policy, which the scope
// job itself runs. That is safe only while none of the skipped checks reads the record files. So
// a line of code or config outside docs/ that could be such a read is refused here until someone
// has looked at it. The search finds a line that:
//   - names the record files;
//   - names docs as a folder by itself: in quotes, as a word of a command, as an option's value,
//     at the start of an anchored pattern or at the end of a path, and ended by anything that
//     cannot carry a path on (a quote, a space, a bracket, a semicolon, the end of the line);
//   - names docs/state, the folder or anything below it;
//   - has anything but a plain name straight after docs/ (a glob, a pattern, a path built in
//     place), has a glob or a pattern after the first letters of a name there (a star, a
//     question mark, a class, a list in braces, a group, an extended glob, a bar, a dot that
//     is counted by `*`, `+`, `?` or `{n}`, or an escape such as `\w`), or has the slash after
//     docs escaped, as a pattern writes it;
//   - picks out markdown files: by a glob, by a quoted `.md`, or by a pattern in which `.md` or
//     `.mdx` ends the name (at the pattern's end, at a word boundary or before a group) or is one
//     of the endings in a group.
//
// record-only-scope.known-mentions.json lists the lines that have been looked at, by their own
// words, each file with the reason its lines are not a check reading the records. A line that is
// new, or whose words have changed, is not on the list, and nor is a second line with the words
// of a listed one. A listed line that has gone must come off the list. Comment lines are not
// searched, and nor is markdown: prose is not a check.
//
// A search cannot find a walk that names nothing: a tool handed the whole repository, or every
// tracked file. Nor can it find a path put together from parts it does not know, or an ending
// compared without its dot (`"md"`): that word is too common in code to refuse. It does not
// find docs among the alternatives of a group or a brace list (`{docs,tools}`), where the word
// is prose far more often than a path, or the first letters of a name written as a plain string
// (`"docs/s"`), or followed by a letter written as a dot that stands for any one (`docs/st.te`)
// or as an escape that spells it (`docs/s\x65ssions`), which no form can tell from another
// folder's or file's name, or from a Windows path. Review holds those.
const QUOTE = '["\'`]';
// What cannot carry a path on: anything but a letter, a digit, `_`, `.`, `-` or a separator.
const PATH_ENDS = String.raw`([^A-Za-z0-9_.\\/-]|$)`;
const RECORD_MENTION = [
  String.raw`docs[\\/]+(sessions|state[\\/]+tasks)`, // the record files, by name
  String.raw`docs[\\/]+state([^A-Za-z0-9_.-]|$)`, // docs/state: the folder, or anything below it
  `${QUOTE}docs[\\\\/]*${QUOTE}`, // docs as a path segment by itself
  // docs as a word of a command, as an option's value or at the start of an anchored pattern
  String.raw`(^|[[:space:]=^])docs[\\/]*${PATH_ENDS}`,
  String.raw`[\\/]docs[\\/]*${PATH_ENDS}`, // docs at the end of a relative path
  // anything but a plain name straight after docs/: a glob, a pattern, a path built in place
  String.raw`docs[\\/]+([^A-Za-z0-9_.\\/"'` + '`' + String.raw`[:space:]-]|\.[*+?{])`,
  // a glob or a pattern after the first letters of a name there: a glob's own characters, the `+ @ !` of an
  // extended glob, a bar, an escape (`\w`, `\S`, `\d`, written with one backslash or more) or a dot that is
  // counted (`.*`, `.+`, `.?`, `.{n}`)
  String.raw`docs[\\/]+[A-Za-z0-9_-]+([*?[{(+@!|]|\\+[wWsSdD]|\.[*+?{])`,
  String.raw`docs\\/`, // the slash after docs escaped, as a pattern writes it
  String.raw`\*\.md`, // a glob of markdown files
  String.raw`[{,]md[,}]`, // markdown among the kinds in a brace glob
  `${QUOTE}\\.md${QUOTE}`, // `.md` as a file ending by itself
  String.raw`\\\.md(x\??)?([$|)(]|\\b)`, // a pattern in which .md or .mdx ends the name, at its end, a boundary or a group
  String.raw`\\\.\((\?:)?([^)]*\|)?mdx?\??[|)]`, // a pattern with md among the endings in a group
].join('|');
// The rule, its tests and the list of lines that have been looked at name the record files
// throughout. A pull request that changes one of them changes .github, so it runs in full.
const NAMES_THEM_THROUGHOUT = new Set(['.github/scripts/record-only-scope.mjs', '.github/scripts/record-only-scope.test.mjs',
  '.github/scripts/record-only-scope.known-mentions.json']);
const KNOWN_MENTIONS = JSON.parse(readFileSync(join(HERE, 'record-only-scope.known-mentions.json'), 'utf8')).files;

const SCRIPT_FILE = /\.(?:[cm]?js|jsx|[cm]?ts|tsx)$/u;

/**
 * A line that is a comment from its first character. A star counts only where it opens or
 * carries on a block comment, so that a glob such as `*.md` at the start of a line is searched.
 * Two dashes count only in SQL: elsewhere they continue a command. A hash opens a comment in
 * YAML, shell and the like; in JavaScript and TypeScript it opens a private field, so there it
 * counts only as `#!`, by itself or before a space.
 */
function isCommentLine(path, text) {
  if (/^(?:\/\/|\/\*|<!--)/u.test(text)) return true;
  if (/^\*(?:[\s/]|$)/u.test(text)) return true;
  if (text.startsWith('#')) return SCRIPT_FILE.test(path) ? /^#(?:!|\s|$)/u.test(text) : true;
  return path.endsWith('.sql') && /^--(?:\s|$)/u.test(text);
}

/**
 * Every tracked file outside docs/ that is not markdown, with the lines of it that the search
 * finds outside a comment: `{ line, text }`, the text without the space around it.
 */
function recordMentions(cwd) {
  const listed = spawnSync('git', ['grep', '-I', '-n', '-z', '-E', RECORD_MENTION, '--', '.', ':(exclude)docs', ':(exclude,glob)**/*.md'],
    { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  // git grep answers 1 when nothing matches, and anything above that is a failure to search.
  assert.ok(listed.status === 0 || (listed.status === 1 && listed.stdout === ''), `git grep failed: ${listed.stderr}`);
  const found = new Map();
  for (const row of listed.stdout.split('\n')) {
    if (row === '') continue;
    const [path, number, ...rest] = row.split('\u0000');
    assert.ok(path && /^[1-9]\d*$/u.test(number ?? ''), `unexpected git grep line: ${JSON.stringify(row)}`);
    const text = rest.join('\u0000').trim();
    if (isCommentLine(path, text)) continue;
    found.set(path, [...(found.get(path) ?? []), { line: Number(number), text }]);
  }
  return found;
}

/**
 * The found lines that nobody has looked at, as `path:line: text`. A listed line passes one
 * found line with its words: where the words stand twice, the list must hold them twice.
 */
function unreviewedRecordMentions(found, known = KNOWN_MENTIONS, throughout = NAMES_THEM_THROUGHOUT) {
  const unreviewed = [];
  for (const [path, lines] of found) {
    if (throughout.has(path)) continue;
    const looked = [...(known[path]?.lines ?? [])];
    for (const { line, text } of lines) {
      const at = looked.indexOf(text);
      if (at === -1) unreviewed.push(`${path}:${line}: ${text}`);
      else looked.splice(at, 1);
    }
  }
  return unreviewed;
}

/** The listed lines that are no longer found in their files, as `path: text`. */
function goneRecordMentions(found, known = KNOWN_MENTIONS) {
  const gone = [];
  for (const [path, entry] of Object.entries(known)) {
    const present = (found.get(path) ?? []).map(({ text }) => text);
    for (const text of entry.lines) {
      const at = present.indexOf(text);
      if (at === -1) gone.push(`${path}: ${text}`);
      else present.splice(at, 1);
    }
  }
  return gone;
}

test('the search finds the ways a check could read the record files, and leaves out comments, markdown and docs/', (t) => {
  const repo = repository('record-readers-'); t.after(repo.cleanup);
  repo.commit({
    // The record files by name: a path, a pattern and a Windows path.
    'packages/api/src/__tests__/task-rows.test.ts': 'const rows = readFileSync("docs/state/tasks.md", "utf8");\n// docs/state/tasks.md is the list\n',
    'tools/lint/patterns.ts': 'const TASK = /^docs\\/state\\/tasks\\/T-\\d+/u;\nconst WINDOWS = "docs\\\\sessions\\\\today.md";\n',
    // A path built from its segments.
    'packages/web/scripts/sessions.mjs': 'for (const file of readdirSync(join(root, "docs", "sessions"))) check(file);\nconst logs = "docs/sessions";\n',
    'tools/lint/build.py': 'records = Path("docs") / "sessions"\nother = Path(\'docs/\')\n',
    // A line that holds a listed line's words and more, alone in its file.
    'tools/lint/longer.py': 'other = Path(\'docs/\') / \'state\'\n',
    // A walk of docs, or of every markdown file.
    'tools/lint/walk.py': '# reads docs/sessions\nfor path in glob("docs/**/*.md"):\n    check(path)\n',
    'tools/lint/tracked.mjs': 'const files = execFileSync("git", ["ls-files", "--", "docs"], { encoding: "utf8" });\nconst prose = execFileSync("git", ["ls-files", "*.md"]);\n',
    '.github/workflows/links.yml': 'steps:\n  - run: lychee docs/state/tasks/*.md # every task record\n  - run: find docs -name notes\n  - run: markdownlint-cli2 "**/*.md"\n',
    // A command carried on to a line that starts with two dashes, and a glob that starts its line.
    '.github/workflows/lint.yml': 'steps:\n  - run: >-\n      git ls-files\n      -- docs/sessions | xargs check\n  - uses: lint-action\n    with:\n      globs: |\n        **/*.md\n        *.md\n',
    // Prose: a comment line is left out; a word after code on the same line is found, to be looked at.
    'packages/web/src/quiet.ts': '/**\n * See docs/sessions/2026-12-10.md.\n */\nexport const quiet = 1; // the docs explain\n/*\n* docs/sessions again\n*/\n',
    'packages/api/drizzle/0001.sql': '-- the docs that name this file\n--\nSELECT 1;\n',
    // Markdown, and docs/ itself, are not searched.
    'packages/web/README.md': 'Decisions are in docs/sessions/ and docs/state/tasks.md.\n',
    'docs/engineering/README.md': 'The records are docs/sessions/ and docs/state/tasks.md.\n',
    'docs/tools/check.mjs': 'const records = "docs/state/tasks.md";\n',
    // docs or docs/state at the end of a relative path, and docs/ in a brace glob or a pattern.
    'tools/lint/relative.mjs': 'const ROOTS = ["../../docs", "./docs/"];\nconst there = resolve(here, "../../docs");\nconst state = join(root, "docs/state");\n'
      + 'const both = "docs/{sessions,state}/**";\nconst logs = /^docs\\/(sessions|state\\/tasks)\\//u;\n',
    'tools/lint/state.sh': '#!/bin/sh\n# lists docs/state\ngit ls-files docs/state\n',
    // Markdown picked out by a brace glob, a quoted ending or a pattern.
    'tools/lint/markdown.ts': 'const all = "**/*.{md,mdx}";\nconst prose = files.filter((file) => file.endsWith(".md"));\nconst MARKDOWN = /\\.md$/u;\n',
    'tools/lint/format.yml': 'steps:\n  - run: npx prettier --check "**/*.{ts,md}"\n',
    // A private field is code: a line that starts with a hash is a comment only outside JavaScript and TypeScript.
    'tools/lint/fields.ts': '#!/usr/bin/env node\n# docs/sessions in a heading\nclass Reader {\n  #root = "docs/sessions";\n  #walk = readdirSync(join(ROOT, "docs"));\n}\n',
    // Anything below docs/state; docs/ in a pattern with its slash escaped or anchored, or in a path built in place.
    'tools/lint/below.mjs': 'for (const file of globSync("docs/state/**")) check(file);\nconst kinds = "docs/state/{tasks.md,tasks}";\n'
      + 'const inDocs = /^docs\\//u;\nconst anywhere = /(^|\\/)docs\\//u;\nconst built = `docs/${folder}/index`;\n',
    'tools/lint/below.py': 'INSIDE = re.compile(r"^docs/")\nALL = re.compile(r"^docs/.*")\nEIGHT = re.compile(r"^docs/.{8}/")\n',
    // docs or docs/state as a shell word, ended by whatever ends a word there.
    'tools/lint/below.sh': '#!/bin/sh\nls docs/state/*\nrg -l TODO docs/state/**\nls ../docs;\n(cd ../docs) && ls\nfind docs| wc -l\ncheck --root=docs\n',
    // Markdown picked out by a pattern: with an x that may follow, among the endings in a group, or as one alternative.
    'tools/lint/markdown-patterns.ts': 'const PROSE = /\\.mdx?$/u;\nconst TEXT = /\\.(md|txt)$/u;\nconst SOURCE = /\\.(?:tsx?|css|md)$/u;\n'
      + 'const NOTES = /(?:[^/]+\\.md|notes\\.txt)$/u;\n',
    // A glob or a pattern that starts with the first letters of a name below docs/.
    'tools/lint/letters.mjs': 'const both = globSync("docs/s{essions,tate}/**");\nconst any = globSync("docs/s*/**");\nconst some = globSync("docs/se*");\n'
      + 'const one = "docs/sta?e/tasks";\n',
    'tools/lint/letters.py': 'RECORDS = re.compile(r"^docs/s(essions|tate)/")\nREST = r"^docs/s.*"\n',
    // After the first letters: an extended glob, a bar, a class, a dot that is counted, an escape written with one
    // backslash or with two, and first letters that are capitals, digits, an underscore or a hyphen.
    'tools/lint/letters-more.mjs': 'const ext = globSync("docs/s@(essions|tate)/**");\nconst plus = globSync("docs/s+(e)ssions/**");\nconst not = globSync("docs/s!(xyz)/**");\n'
      + 'const twice = new RegExp("^docs/s\\\\w+/");\nconst cls = globSync("docs/s[et]*/**");\nconst caps = "docs/S*/**";\nconst digits = "docs/2026*/**";\n'
      + 'const under = "docs/s_*/**";\nconst hyphen = "docs/s-*/**";\n',
    'tools/lint/letters-more.py': 'RECORDS = re.compile(r"^docs/s\\w+/")\nLATER = r"^docs/se\\S*/"\nEITHER = re.compile(r"^docs/s|^tools/")\nREST = r"^docs/s.+"\nMAYBE = r"^docs/s.?essions"\n'
      + 'DIGITS = r"^docs/s\\d+"\nNOT_DIGITS = r"^docs/s\\D+"\nNOT_WORD = r"^docs/s\\W"\nSPACE = r"^docs/s\\s"\nSEVEN = r"^docs/s.{7}/"\n',
    'tools/lint/letters-more.sh': '#!/bin/sh\ngrep -rlE "^docs/st\\w+/tasks" .\n',
    // Markdown picked out by a pattern that ends the name at a word boundary or in a group.
    'tools/lint/markdown-ends.ts': 'const PROSE = /\\.md\\b/u;\nconst ANCHORED = /\\.md(?:$|#)/u;\n',
    // Another folder under docs/, and the word inside a longer one, are not the records.
    'packages/web/src/plain.ts': 'const other = "docs/plan/next.md";\nexport const mydocs = "documents";\nimport { docsUrl } from "./docs-url.js";\nconst notes = "notes.md";\n'
      // Nor are a name that only starts like docs/state, a folder whose name goes on, one named markdown file, or an ending that only holds the letters.
      + 'const statement = "docs/statement.txt";\nconst archive = "/docs-archive/";\nconst one = /acoustic-data\\.md/iu;\nconst scripts = /\\.(cmd|bat)$/u;\n'
      // The search's stated limits: an ending compared without its dot, docs among the alternatives of a
      // brace list, and the first letters of a name written as a plain string.
      + 'const size = "md";\nconst among = "{docs,tools}/**";\nconst prefixed = name.startsWith("docs/s");\n',
  }, 'files that do and do not name the records');
  const found = recordMentions(repo.root);
  assert.deepEqual(Object.fromEntries([...found].sort().map(([path, lines]) => [path, lines.map(({ line }) => line)])), {
    '.github/workflows/links.yml': [2, 3, 4],
    '.github/workflows/lint.yml': [4, 8, 9],
    'packages/api/src/__tests__/task-rows.test.ts': [1],
    'packages/web/scripts/sessions.mjs': [1, 2],
    'packages/web/src/quiet.ts': [4],
    'tools/lint/below.mjs': [1, 2, 3, 4, 5],
    'tools/lint/below.py': [1, 2, 3],
    'tools/lint/below.sh': [2, 3, 4, 5, 6, 7],
    'tools/lint/build.py': [1, 2],
    'tools/lint/fields.ts': [4, 5],
    'tools/lint/format.yml': [2],
    'tools/lint/letters.mjs': [1, 2, 3, 4],
    'tools/lint/letters-more.mjs': [1, 2, 3, 4, 5, 6, 7, 8, 9],
    'tools/lint/letters-more.py': [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    'tools/lint/letters-more.sh': [2],
    'tools/lint/letters.py': [1, 2],
    'tools/lint/longer.py': [1],
    'tools/lint/markdown-ends.ts': [1, 2],
    'tools/lint/markdown-patterns.ts': [1, 2, 3, 4],
    'tools/lint/markdown.ts': [1, 2, 3],
    'tools/lint/patterns.ts': [1, 2],
    'tools/lint/relative.mjs': [1, 2, 3, 4, 5],
    'tools/lint/state.sh': [3],
    'tools/lint/tracked.mjs': [1, 2],
    'tools/lint/walk.py': [2],
  });
  // Each spelling after the first letters is found by its own words, so a form that loses one fails on the line it loses.
  const words = new Set([...found].flatMap(([path, rows]) => rows.map(({ text }) => `${path}: ${text}`)));
  for (const line of ['tools/lint/letters-more.mjs: const ext = globSync("docs/s@(essions|tate)/**");', 'tools/lint/letters-more.mjs: const plus = globSync("docs/s+(e)ssions/**");',
    'tools/lint/letters-more.mjs: const not = globSync("docs/s!(xyz)/**");', 'tools/lint/letters-more.mjs: const twice = new RegExp("^docs/s\\\\w+/");',
    'tools/lint/letters-more.mjs: const cls = globSync("docs/s[et]*/**");', 'tools/lint/letters-more.mjs: const caps = "docs/S*/**";', 'tools/lint/letters-more.mjs: const digits = "docs/2026*/**";',
    'tools/lint/letters-more.mjs: const under = "docs/s_*/**";', 'tools/lint/letters-more.mjs: const hyphen = "docs/s-*/**";',
    'tools/lint/letters-more.py: RECORDS = re.compile(r"^docs/s\\w+/")', 'tools/lint/letters-more.py: LATER = r"^docs/se\\S*/"', 'tools/lint/letters-more.py: EITHER = re.compile(r"^docs/s|^tools/")',
    'tools/lint/letters-more.py: REST = r"^docs/s.+"', 'tools/lint/letters-more.py: MAYBE = r"^docs/s.?essions"', 'tools/lint/letters-more.py: DIGITS = r"^docs/s\\d+"',
    'tools/lint/letters-more.py: NOT_DIGITS = r"^docs/s\\D+"', 'tools/lint/letters-more.py: NOT_WORD = r"^docs/s\\W"', 'tools/lint/letters-more.py: SPACE = r"^docs/s\\s"',
    'tools/lint/letters-more.py: SEVEN = r"^docs/s.{7}/"', 'tools/lint/below.py: EIGHT = re.compile(r"^docs/.{8}/")',
    'tools/lint/letters-more.sh: grep -rlE "^docs/st\\w+/tasks" .', 'tools/lint/letters.mjs: const both = globSync("docs/s{essions,tate}/**");', 'tools/lint/letters.mjs: const any = globSync("docs/s*/**");',
    'tools/lint/letters.mjs: const one = "docs/sta?e/tasks";', 'tools/lint/letters.py: RECORDS = re.compile(r"^docs/s(essions|tate)/")', 'tools/lint/letters.py: REST = r"^docs/s.*"'])
    assert.ok(words.has(line), line);
  // A line is passed by its own words, wherever in its file it now stands. Words that have
  // changed are a new line, and so is any line of a file that is not on the list.
  const known = {
    'tools/lint/patterns.ts': { why: 'both lines looked at', lines: ['const WINDOWS = "docs\\\\sessions\\\\today.md";', 'const TASK = /^docs\\/state\\/tasks\\/T-\\d+/u;'] },
    'tools/lint/walk.py': { why: 'looked at before it changed', lines: ['for path in glob("docs/*.md"):'] },
    'tools/lint/build.py': { why: 'one of its two lines looked at', lines: ['other = Path(\'docs/\')'] },
    'tools/lint/longer.py': { why: 'a shorter line was looked at', lines: ['other = Path(\'docs/\')'] },
  };
  const unreviewed = unreviewedRecordMentions(found, known, new Set(['.github/workflows/links.yml', '.github/workflows/lint.yml',
    'tools/lint/below.mjs', 'tools/lint/below.py', 'tools/lint/below.sh', 'tools/lint/fields.ts', 'tools/lint/format.yml',
    'tools/lint/letters-more.mjs', 'tools/lint/letters-more.py', 'tools/lint/letters-more.sh', 'tools/lint/letters.mjs', 'tools/lint/letters.py', 'tools/lint/markdown-ends.ts', 'tools/lint/markdown-patterns.ts', 'tools/lint/markdown.ts', 'tools/lint/relative.mjs', 'tools/lint/state.sh']));
  assert.deepEqual(unreviewed.map((row) => row.slice(0, row.indexOf(': '))).sort(), ['packages/api/src/__tests__/task-rows.test.ts:1',
    'packages/web/scripts/sessions.mjs:1', 'packages/web/scripts/sessions.mjs:2', 'packages/web/src/quiet.ts:4', 'tools/lint/build.py:1',
    'tools/lint/longer.py:1', 'tools/lint/tracked.mjs:1', 'tools/lint/tracked.mjs:2', 'tools/lint/walk.py:2']);
  assert.ok(unreviewed.includes('tools/lint/walk.py:2: for path in glob("docs/**/*.md"):'));
  // A listed line passes a found line with exactly its words: one that holds those words and more is a new line.
  assert.ok(unreviewed.includes("tools/lint/longer.py:1: other = Path('docs/') / 'state'"));
  assert.ok(!unreviewed.some((row) => row.startsWith('tools/lint/build.py:2:')));
  // The listed line that changed its words is gone from its file, and must come off the list.
  assert.deepEqual(goneRecordMentions(found, known), ['tools/lint/walk.py: for path in glob("docs/*.md"):', "tools/lint/longer.py: other = Path('docs/')"]);

  // A listed line passes one line with its words. A second line with the same words is a new line:
  // a read written over several lines can have a line that is word for word a listed one.
  const twice = repository('record-readers-twice-'); t.after(twice.cleanup);
  twice.commit({ 'tools/night/units.test.ts': 'const changed = [\n  "docs/state/tasks.md",\n];\nconst rows = readFileSync(\n  "docs/state/tasks.md",\n  "utf8");\n' }, 'the same words twice');
  const both = recordMentions(twice.root);
  const once = { 'tools/night/units.test.ts': { why: 'a made-up changed path', lines: ['"docs/state/tasks.md",'] } };
  assert.deepEqual(unreviewedRecordMentions(both, once), ['tools/night/units.test.ts:5: "docs/state/tasks.md",']);
  const listedTwice = { 'tools/night/units.test.ts': { why: 'both looked at', lines: ['"docs/state/tasks.md",', '"docs/state/tasks.md",'] } };
  assert.deepEqual(unreviewedRecordMentions(both, listedTwice), []);
  assert.deepEqual(goneRecordMentions(both, listedTwice), []);
  assert.deepEqual(goneRecordMentions(new Map(), listedTwice).length, 2);
});

test('the list of lines that have been looked at gives a reason for every file', () => {
  for (const [path, entry] of Object.entries(KNOWN_MENTIONS)) {
    assert.ok(!NAMES_THEM_THROUGHOUT.has(path), `${path} needs no entry`);
    assert.ok(typeof entry.why === 'string' && entry.why.length >= 20, `${path}: a reason`);
    assert.ok(Array.isArray(entry.lines) && entry.lines.length > 0 && entry.lines.every((line) => typeof line === 'string' && line === line.trim() && line !== ''), `${path}: its lines`);
  }
});

test('no check outside the record rule reads the record files: no line that could is new', () => {
  const root = join(HERE, '..', '..');
  const inside = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root, encoding: 'utf8' });
  assert.equal(inside.stdout.trim(), 'true', 'this test reads the tracked files, so it needs the git checkout');
  const found = recordMentions(root);
  const gone = goneRecordMentions(found);
  assert.deepEqual(gone, [], `These listed lines are no longer in their files:\n  ${gone.join('\n  ')}\n`
    + 'Take them off the list in .github/scripts/record-only-scope.known-mentions.json. A line that is listed and gone would be '
    + 'passed unseen if its words came back as a read.');
  const unreviewed = unreviewedRecordMentions(found);
  assert.deepEqual(unreviewed, [], 'These lines could be a check reading the record files: they name docs/sessions or docs/state/tasks, '
    + `name docs as a folder, or glob docs/ or markdown files. Nobody has looked at them yet:\n  ${unreviewed.join('\n  ')}\n`
    + 'A pull request that changes only record files skips every check, so no check may read them.\n'
    + 'If a line reads them, take those paths out of RECORD_PATHS in .github/scripts/record-only-scope.mjs in this same pull request, '
    + 'so that a change to them runs every check again.\n'
    + 'If it does not (a message, a made-up path in a test, a path it refuses, another use of the word), add the line as it is written '
    + 'to its file\'s entry in .github/scripts/record-only-scope.known-mentions.json, with the reason.');
});

// ---------------------------------------------------------------------------------------------
// The shards: the workflow, the browser gate and the API check agree on how many there are
// ---------------------------------------------------------------------------------------------

/** The matrix of a job, as written: `shard: [1, 2, ...]`. */
function shardsOf(job) {
  const matrix = job.lines.map((line) => /^ {8}shard: \[(.+)\]$/u.exec(line)?.[1]).filter(Boolean);
  assert.equal(matrix.length, 1, 'one shard matrix');
  return matrix[0].split(', ').map(Number);
}
const upTo = (count) => Array.from({ length: count }, (_, index) => index + 1);
const UNION_STEP = 'Every required PostgreSQL suite ran in exactly one shard';

test('the browser shards are the number the release gate requires, in the job, the listing, the run and the shares', () => {
  const job = JOBS.get('e2e'), text = job.lines.join('\n'), count = BROWSER_POLICY.cpuShards;
  assert.deepEqual(shardsOf(job), upTo(count));
  assert.ok(job.lines.includes(`    name: E2E CPU (\${{ matrix.shard }}/${count})`));
  // The listing and the run are cut the same way, or the gate would find a shard's results differ from its listing.
  const shardOptions = [...text.matchAll(/--shard=(\$\{\{ matrix\.shard \}\}\/\d+)/gu)].map((match) => match[1]);
  assert.deepEqual(shardOptions, [`\${{ matrix.shard }}/${count}`, `\${{ matrix.shard }}/${count}`]);
  // The listing and the run leave out the same cases: the GPU worker's and the built-site job's, joined into
  // the one list Playwright reads, so neither is run twice and the gate finds each in its own job (T-965).
  assert.equal(scriptOf(job, 'List the cases that other jobs run'),
    '{ cat .github/gpu/gpu-tests.txt; echo; cat .github/gpu/built-site-tests.txt; } > "$RUNNER_TEMP/not-cpu-tests.txt"\n');
  assert.ok(scriptOf(job, 'Record the scheduled browser inventory').includes(' --list --test-list-invert="$RUNNER_TEMP/not-cpu-tests.txt" --shard='));
  assert.ok(stepOf(job, 'Run E2E tests').some((line) => line.includes(' e2e --test-list-invert="$RUNNER_TEMP/not-cpu-tests.txt" --shard=')));
  assert.equal(text.split('--test-list-invert=').length - 1, 3, 'the shares, the listing and the run, nothing else');
  assert.ok(stepOf(job, 'Bind CPU artifacts to this checkout and run attempt').includes(
    '        run: node .github/gpu/reconcile-browser.mjs record-cpu --directory packages/web/playwright-report --shard ${{ matrix.shard }}'));
  // The cases run against the app built once in this job, by the config the run serves it with, and no other step builds or serves.
  // Beside the build the shares are worked out, from the same list of cases to leave out. Shares written into the workflow
  // went stale with the next case (25 December 2026), so nothing in it sets any.
  const PREPARE = "Build the app the cases open, install Playwright's Chromium, share the cases out";
  assert.deepEqual(commandOf(job, PREPARE), ['node .github/scripts/side-by-side.mjs',
    '"pnpm --filter @omnitwin/web exec vite build --config e2e/vite.built.config.ts --mode development"',
    '"pnpm --filter @omnitwin/web exec playwright install chromium"',
    '"pnpm --filter @omnitwin/web exec playwright test --list --test-list-invert=$RUNNER_TEMP/not-cpu-tests.txt --reporter=../../.github/scripts/e2e-shard-weights.mjs"']);
  assert.equal(WORKFLOW.split('PWTEST_SHARD_WEIGHTS').length, 1, 'no job and no step sets its own shares');
  // The shares reach only the steps that follow, so the listing and the run both come after them.
  const steps = job.lines.filter((line) => line.startsWith('      - name: ')).map((line) => line.slice('      - name: '.length));
  assert.deepEqual(steps.slice(steps.indexOf('List the cases that other jobs run'), steps.indexOf('Run E2E tests') + 1),
    ['List the cases that other jobs run', PREPARE, 'Record the scheduled browser inventory', 'Run E2E tests']);
  assert.ok(stepOf(job, 'Run E2E tests').includes('          E2E_WEB_SERVER: built'), 'the run step serves the built app');
  // The warm-up's switch is on the step that runs the cases and nowhere else in the workflow: a listing launches no
  // browser, and no other job's run is given it.
  assert.ok(stepOf(job, 'Run E2E tests').includes('          E2E_WARM_UP: "1"'), 'the run step asks for the warm-up');
  assert.equal(WORKFLOW.split('E2E_WARM_UP').length, 2, 'nothing else in the workflow names the warm-up');
  // The gate takes the artifacts of this run attempt by the name the shards upload them under.
  assert.ok(stepOf(job, 'Upload Playwright results and evidence').includes(
    '          name: playwright-results-${{ github.run_id }}-${{ github.run_attempt }}-shard-${{ matrix.shard }}'));
  assert.ok(stepOf(JOBS.get('browser-gate'), 'Download all CPU shard receipts from this run attempt').includes(
    '          pattern: playwright-results-${{ github.run_id }}-${{ github.run_attempt }}-shard-*'));
});


// T-965: the page-load case times the site a visitor loads. The Build job names its dist by a
// digest and passes it on; the built-site job serves that dist, not a build of its own, runs only
// the cases its list names, and binds its receipt to the dist; the release gate reads it.
test('the built-site job serves the Build job dist and runs only the built-site list, and the release gate reads its receipt', () => {
  const build = JOBS.get('build');
  assert.ok(build.lines.includes('      dist_sha256: ${{ steps.dist.outputs.sha256 }}'));
  const digest = 'find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -c1-64';
  assert.ok(stepOf(build, "Name the web app's dist by its files").includes(`        run: echo "sha256=$(${digest})" >> "$GITHUB_OUTPUT"`));
  const upload = stepOf(build, "Pass the web app's dist on to the built-site job");
  for (const line of ['          name: web-dist-${{ github.run_id }}-${{ github.run_attempt }}', '          path: packages/web/dist/',
    '          include-hidden-files: true', '          if-no-files-found: error'])
    assert.ok(upload.includes(line), line);
  const job = JOBS.get('built-site'), text = job.lines.join('\n');
  assert.ok(job.lines.includes('      E2E_WEB_SERVER: preview'), 'the whole job serves the built site');
  assert.doesNotMatch(text, /pnpm build|pnpm --filter @omnitwin\/web (?:run )?build/u, 'the job never builds the web app itself');
  assert.ok(stepOf(job, "Download the Build job's dist").includes('          name: web-dist-${{ github.run_id }}-${{ github.run_attempt }}'));
  // Before the run: the downloaded dist is the one the Build job made, or the job stops.
  assert.equal(scriptOf(job, 'Require the dist the Build job made'), [`found=$(${digest})`,
    'if [ -z "$BUILD_DIST_SHA256" ] || [ "$found" != "$BUILD_DIST_SHA256" ]; then',
    '  echo "::error::The downloaded dist ($found) is not the one the Build job made (${BUILD_DIST_SHA256:-no digest})."',
    '  exit 1', 'fi', ''].join('\n'));
  assert.ok(stepOf(job, 'Require the dist the Build job made').includes('          BUILD_DIST_SHA256: ${{ needs.build.outputs.dist_sha256 }}'));
  // A hang ends in Playwright's own report, under its 26-minute global timeout, before the job's.
  const minutes = Number(/^ {4}timeout-minutes: (\d+)$/mu.exec(text)?.[1]);
  assert.ok(minutes > 26, `the built-site job's timeout, ${String(minutes)} minutes, must be above Playwright's 26`);
  assert.ok(scriptOf(job, 'Record the scheduled browser inventory').includes(' --list --test-list=../../.github/gpu/built-site-tests.txt --update-snapshots=none'));
  assert.ok(stepOf(job, 'Run the built-site cases').some((line) => line.includes(' e2e --test-list=../../.github/gpu/built-site-tests.txt --update-snapshots=none')));
  assert.equal(text.split('--test-list').length - 1, 2, 'the listing and the run, nothing else');
  assert.doesNotMatch(text, /--shard|--repeat-each|--retries/u);
  // After the run: the receipt hashes the dist that was served and is never handed the Build job's digest.
  const bind = stepOf(job, 'Bind the built-site artifacts to this checkout, run attempt and dist');
  assert.ok(bind.includes('        run: node .github/gpu/reconcile-browser.mjs record-built-site --directory packages/web/playwright-report --dist packages/web/dist'));
  assert.ok(!bind.join('\n').includes('BUILD_DIST_SHA256'), "the receipt does not copy the Build job's digest");
  assert.ok(stepOf(job, 'Upload the built-site results and evidence').includes('          name: built-site-results-${{ github.run_id }}-${{ github.run_attempt }}'));
  const gate = JOBS.get('browser-gate');
  assert.ok(stepOf(gate, "Download the built-site job's receipt from this run attempt").includes('          path: browser-artifacts/built-site'));
  const verify = stepOf(gate, 'Require the complete unchanged browser inventory and both jobs');
  for (const line of ['          BUILD_JOB_RESULT: ${{ needs.build.result }}', '          BUILT_SITE_JOB_RESULT: ${{ needs.built-site.result }}',
    '          BUILD_DIST_SHA256: ${{ needs.build.outputs.dist_sha256 }}'])
    assert.ok(verify.includes(line), line);
});

// The gate comes last, so every change waits for each second in it. What it holds the browser jobs against is therefore
// collected beside them, by a job with a checkout of its own that reads nothing of theirs.
const [INVENTORY_STEP, SCOPE_AGAIN] = ['Independently collect every browser case and committed source', 'Independently decide the GPU scope'];
test('the release gate judges by an inventory that a job of its own collected, and requires that job to have succeeded', () => {
  const inventory = JOBS.get('browser-inventory'), gate = JOBS.get('browser-gate'), text = inventory.lines.join('\n');
  // Every case of the committed suite, with no share and no list of cases to take or to leave out, and every committed file.
  assert.equal(scriptOf(inventory, INVENTORY_STEP), [
    'pnpm --filter @omnitwin/web exec playwright test --list --update-snapshots=none --reporter=json > browser-gate-evidence/full-inventory.json',
    'python3 .github/gpu/source_manifest.py --repo "$GITHUB_WORKSPACE" --commit "$GITHUB_SHA" > browser-gate-evidence/source.json', ''].join('\n'));
  // The policy reads every file of the commit, so this checkout leaves none out.
  assert.deepEqual(stepOf(inventory, 'Checkout independently for complete inventory').filter(Boolean), ['        uses: actions/checkout@v5']);
  // It hears of no other job but the scope job that lets it run.
  assert.doesNotMatch(text, /needs\.(?!changes\.outputs\.)|download-artifact|actions\/cache/u);
  // Passed on under this run attempt's own name, and read under that name alone.
  const name = '          name: browser-inventory-${{ github.run_id }}-${{ github.run_attempt }}';
  const pass = stepOf(inventory, 'Pass them on to the browser release gate'), take = stepOf(gate, 'Download the independent inventory from this run attempt');
  for (const line of [name, '          path: browser-gate-evidence/', '          if-no-files-found: error']) assert.ok(pass.includes(line), line);
  assert.deepEqual(take.filter(Boolean), ['        uses: actions/download-artifact@v4', '        with:', name, '          path: browser-gate-evidence']);
  const verify = stepOf(gate, 'Require the complete unchanged browser inventory and both jobs');
  assert.ok(verify.includes('          INVENTORY_JOB_RESULT: ${{ needs.browser-inventory.result }}'));
  assert.deepEqual(commandOf(gate, 'Require the complete unchanged browser inventory and both jobs'), ['node .github/gpu/reconcile-browser.mjs verify',
    '--artifacts-root browser-artifacts', '--inventory browser-gate-evidence/full-inventory.json', '--source browser-gate-evidence/source.json',
    '--gpu-scope browser-gate-evidence/gpu-scope.json', '--gpu-directory browser-gate-evidence/gpu', '--output browser-gate-evidence/reconciliation.json']);
  // The job that decides installs no package and runs none.
  assert.doesNotMatch(gate.lines.join('\n'), /pnpm|playwright test|npx/u);
});

test('the release gate takes the inventory only as its job collected it', (t) => {
  if (!needsBash(t)) return;
  const inventory = JOBS.get('browser-inventory'), gate = JOBS.get('browser-gate');
  const [say, take] = [scriptOf(inventory, 'Say what was collected'), scriptOf(gate, 'Take only what that job collected')];
  assert.ok(inventory.lines.includes('      digest: ${{ steps.collected.outputs.digest }}'));
  assert.ok(stepOf(gate, 'Take only what that job collected').includes('          COLLECTED: ${{ needs.browser-inventory.outputs.digest }}'));
  const lay = (files) => {
    const root = mkdtempSync(join(tmpdir(), 'collected-')); t.after(() => { rmSync(root, { recursive: true, force: true }); });
    mkdirSync(join(root, 'browser-gate-evidence'));
    for (const [name, words] of Object.entries(files)) writeFileSync(join(root, 'browser-gate-evidence', name), words);
    return root;
  };
  const files = { 'full-inventory.json': '{"suites":[]}\n', 'source.json': '{"files":[]}\n', 'gpu-scope.json': '{"required":true}\n' };
  const { status, outputs: { digest } } = runStep(say, lay(files));
  assert.equal(status, 0);
  assert.match(digest, /^[0-9a-f]{64}$/u);
  const taken = (found, told = digest) => runStep(take, lay(found), { COLLECTED: told }).status === 0;
  assert.equal(taken(files), true);
  for (const name of Object.keys(files)) {
    assert.equal(taken({ ...files, [name]: `${files[name]} ` }), false, `another ${name}`);
    assert.equal(taken(Object.fromEntries(Object.entries(files).filter(([other]) => other !== name))), false, `no ${name}`);
  }
  assert.equal(taken({ ...files, 'source.json': files['gpu-scope.json'], 'gpu-scope.json': files['source.json'] }), false, 'two of them changed places');
  assert.equal(taken({ ...files, 'full-inventory.json': '{"suites":[]}', 'source.json': '\n{"files":[]}\n' }), false, 'the end of one stands in the next');
  assert.equal(taken(files, ''), false, 'the job said nothing');
});

test('the inventory job decides the GPU scope for itself in a one-commit checkout: by the change alone, and in scope without a base', (t) => {
  if (!needsBash(t)) return;
  const script = scriptOf(JOBS.get('browser-inventory'), SCOPE_AGAIN);
  const origin = repository('inventory-scope-'); t.after(origin.cleanup);
  origin.git('config', 'uploadpack.allowAnySHA1InWant', 'true');
  // GitHub's part is a stand-in: it confirms the commit it is given, unless the case says that it answers otherwise.
  const confirms = 'if (process.argv[2] !== "--confirm") process.exit(2);\nif (process.env.CONFIRMS === "nothing") process.exit(1);\n'
    + 'process.stdout.write(`${process.env.CONFIRMS ?? process.argv[3]}\\n`);\n';
  origin.commit({ '.github/gpu/gpu-scope.mjs': readFileSync(join(HERE, '..', 'gpu', 'gpu-scope.mjs'), 'utf8'), '.github/gpu/last-green.mjs': confirms,
    'packages/web/src/twin/tour.ts': 'one\n' }, 'start');
  const trunk = origin.git('rev-parse', '--abbrev-ref', 'HEAD');
  // Two pull requests, each joined with a master that has meanwhile changed the tour itself.
  const joined = (branch, files) => {
    origin.git('checkout', '--quiet', '-b', branch, trunk);
    origin.commit(files, branch);
    origin.git('checkout', '--quiet', '-b', `${branch}-joined`, trunk);
    const base = origin.commit({ 'packages/web/src/twin/tour.ts': `two, before ${branch}\n` }, 'master moved');
    origin.git('merge', '--quiet', '--no-ff', '-m', 'joined', branch);
    return { base, head: origin.git('rev-parse', 'HEAD') };
  };
  const words = joined('words', { 'docs/notes.md': 'a line\n' }), tour = joined('tour', { 'packages/web/src/twin/shell.ts': 'a line\n' });
  const answer = (head, event, lastGreen, { edited = (text) => text, env = {} } = {}) => {
    const checkout = repository('inventory-scope-checkout-'); t.after(checkout.cleanup);
    checkout.git('remote', 'add', 'origin', pathToFileURL(origin.root).href);
    checkout.git('fetch', '--quiet', '--no-tags', '--depth=1', 'origin', head);
    checkout.git('checkout', '--quiet', '--detach', 'FETCH_HEAD');
    const ran = runStep(edited(script.replace('sleep 5', 'sleep 0')), checkout.root, { GITHUB_EVENT_NAME: event, LAST_GREEN: lastGreen, GITHUB_SHA: head, ...env });
    assert.equal(ran.status, 0, ran.stderr);
    const decision = JSON.parse(readFileSync(join(checkout.root, 'browser-gate-evidence', 'gpu-scope.json'), 'utf8'));
    assert.deepEqual(ran.outputs, { required: String(decision.required) });
    return decision;
  };
  const quiet = answer(words.head, 'pull_request', '');
  assert.deepEqual([quiet.base, quiet.required, quiet.changedFiles], [words.base, false, 1]);
  const loud = answer(tour.head, 'pull_request', '');
  assert.deepEqual([loud.base, loud.required, loud.reasons], [tour.base, true, [{ path: 'packages/web/src/twin/shell.ts', rule: 'tour' }]]);
  assert.deepEqual([answer(words.head, 'push', words.base).base, answer(words.head, 'push', words.base).required], [words.base, false]);
  // The first job named a commit that GitHub does not confirm, or GitHub says nothing: in scope.
  assert.deepEqual([answer(words.head, 'push', words.base, { env: { CONFIRMS: '' } }).required, answer(words.head, 'push', words.base, { env: { CONFIRMS: 'nothing' } }).required], [true, true]);
  // A pull request is compared with its own base, and GitHub is not asked.
  assert.equal(answer(words.head, 'pull_request', '', { env: { CONFIRMS: 'nothing' } }).base, words.base);
  // No base, and one that the origin does not have.
  assert.equal(answer(words.head, 'push', '0'.repeat(40)).required, true);
  assert.equal(answer(words.head, 'push', 'e'.repeat(40)).required, true);
  // The question for the base fails by itself: in scope too, and never the change compared with itself.
  const fails = (text) => { const asked = text.replace('$(node .github/gpu/gpu-scope.mjs --event', '$(false --event'); assert.notEqual(asked, text); return asked; };
  assert.equal(answer(words.head, 'push', words.base, { edited: fails }).required, true);
});

/** The words of a step's folded command (`run: >-`), one for each option as written. */
function commandOf(job, name) {
  const lines = stepOf(job, name), start = lines.indexOf('        run: >-');
  assert.notEqual(start, -1, `step has no folded command: ${name}`);
  return lines.slice(start + 1).filter((line) => line.startsWith('          ')).map((line) => line.trim());
}
/** The addresses a step names, by the variable's name, and the image its lanes run. */
function addressesOf(job, name) {
  return stepOf(job, name).map((line) => /^ {10}(VENVIEWER_[A-Z_]+_DATABASE_URL): (\S+)$/u.exec(line)).filter(Boolean).map(([, variable, address]) => [variable, address]);
}
const LANES_IMAGE = '          POSTGRES_IMAGE: mirror.gcr.io/library/postgres:16@sha256:';

test('the API shards are one number in the job, the run, each job\'s check and the check across them', () => {
  const job = JOBS.get('test-api'), text = job.lines.join('\n');
  const shards = shardsOf(job), count = shards.length;
  assert.deepEqual(shards, upTo(count));
  assert.ok(count >= 2);
  assert.ok(job.lines.includes(`    name: Test (API \${{ matrix.shard }}/${count})`));
  // Each job runs its lanes, and each lane one Vitest shard: lanes.mjs works out which, and its own test holds that the
  // jobs together run each shard once. Every lane writes a report of its own, and the joined one is what the next step reads.
  const name = `Test (Vitest, API with its PostgreSQL suites, job \${{ matrix.shard }} of ${count})`, run = commandOf(job, name);
  const lanes = Number(/^node \.github\/scripts\/lanes\.mjs --lanes ([1-9]) --job/u.exec(run[0])?.[1]);
  assert.deepEqual(run, [`node .github/scripts/lanes.mjs --lanes ${lanes} --job \${{ matrix.shard }}/${count}`,
    '--image "$POSTGRES_IMAGE" --databases-from VENVIEWER_ --port 55476 --minutes 15 --logs "$RUNNER_TEMP/lanes"',
    '--merge-reports packages/api/.test-results/api-vitest/report-{lane}.json',
    '-- pnpm --filter @omnitwin/api run test --shard={shard}',
    '--reporter=default --reporter=github-actions --reporter=json', '--outputFile=.test-results/api-vitest/report-{lane}.json']);
  assert.equal(shards.flatMap((shard) => shardsOfJob(`${shard}/${count}`, lanes)).length, new Set(shards.flatMap((shard) => shardsOfJob(`${shard}/${count}`, lanes))).size);
  assert.ok(stepOf(job, name).some((line) => line.startsWith(LANES_IMAGE)), 'the lanes run the image pinned by its digest');
  // Every address is one the lanes accept, and none is DATABASE_URL, which could name a real one.
  const addresses = addressesOf(job, name);
  assert.ok(addresses.length > 20);
  databasesNamed(Object.fromEntries(addresses), 'VENVIEWER_', 55476);
  assert.doesNotMatch(text, /^\s+DATABASE_URL:/mu);
  const check = stepOf(job, 'Required PostgreSQL suites in this job ran').map((line) => line.trim());
  assert.deepEqual(commandOf(job, 'Required PostgreSQL suites in this job ran'), [
    'pnpm --filter @omnitwin/api exec tsx src/scripts/check-required-postgres-suites.ts', `--shard \${{ matrix.shard }}/${count}`,
    '--receipt .test-results/api-vitest/required-suites.json', '.test-results/api-vitest/report.json']);
  // The check runs whatever the tests did, so a job that failed still says which suites it ran.
  assert.ok(check.includes('if: ${{ !cancelled() }}'));
  assert.equal([...text.matchAll(/--(?:shard|job)[= ]\$\{\{ matrix\.shard \}\}\/(\d+)/gu)].length, 2);
  // The receipt travels in the artifact the union check downloads, under the name it reads.
  const upload = stepOf(job, 'Upload API Vitest report and required-suite receipt');
  assert.ok(upload.includes('          name: api-vitest-report-${{ github.run_id }}-${{ github.run_attempt }}-shard-${{ matrix.shard }}'));
  assert.ok(upload.includes('          path: packages/api/.test-results/api-vitest/'));
  assert.ok(upload.includes('        if: ${{ !cancelled() }}'));
  // A job that succeeds always leaves an artifact for its own attempt, so an older attempt's can never stand in for it.
  assert.ok(upload.includes('          if-no-files-found: error'));
  const union = JOBS.get('test-api-suites');
  assert.ok(stepOf(union, 'Download the receipt of every API shard').includes('          pattern: api-vitest-report-${{ github.run_id }}-*-shard-*'));
  assert.ok(stepOf(union, 'Download the receipt of every API shard').includes('          path: api-shard-artifacts'));
  // The step requires the check's own verdict for this number of shards, as well as its exit code.
  assert.ok(stepOf(union, UNION_STEP).includes('        shell: bash'));
  assert.equal(scriptOf(union, UNION_STEP),
    `node .github/scripts/api-required-suites.mjs --artifacts-root api-shard-artifacts --shards ${count} | tee api-required-suites.txt\n`
    + `grep -Eq '^All [1-9][0-9]* required PostgreSQL suites ran every test, each in exactly one of ${count} shards \\(' api-required-suites.txt\n`);
  // The file the shards write is the one the union check reads.
  assert.equal(RECEIPT_FILE, 'required-suites.json');
});

test('the workflow\'s own union step passes only on the check\'s own verdict, for the right number of shards', (t) => {
  if (!needsBash(t)) return;
  const script = scriptOf(JOBS.get('test-api-suites'), UNION_STEP);
  const count = shardsOf(JOBS.get('test-api')).length;
  // A stand-in for the check at the path the step calls: it says and answers what it is told to.
  const workspace = mkdtempSync(join(tmpdir(), 'record-scope-union-')); t.after(() => rmSync(workspace, { recursive: true, force: true }));
  mkdirSync(join(workspace, '.github', 'scripts'), { recursive: true });
  writeFileSync(join(workspace, '.github', 'scripts', 'api-required-suites.mjs'),
    'process.stdout.write(process.env.STAND_IN_SAYS ?? "");\nprocess.exitCode = Number(process.env.STAND_IN_ANSWERS ?? 0);\n');
  const statusOf = (says, answers = '0') => runStep(script, workspace, { STAND_IN_SAYS: says, STAND_IN_ANSWERS: answers }, ['-o', 'pipefail']).status;
  const verdict = `${verdictLine({ required: 95, shards: Array(count).fill(23) })}\n`;
  assert.equal(statusOf(verdict), 0);
  // The check started and checked nothing: no verdict, and still exit 0.
  assert.notEqual(statusOf(''), 0);
  // The check failed, whatever it printed.
  assert.notEqual(statusOf(verdict, '1'), 0);
  assert.notEqual(statusOf('', '1'), 0);
  // A verdict for another number of shards, for no suites, or that is not the whole line.
  assert.notEqual(statusOf(`${verdictLine({ required: 95, shards: Array(count + 1).fill(19) })}\n`), 0);
  assert.notEqual(statusOf(`${verdictLine({ required: 0, shards: Array(count).fill(0) })}\n`), 0);
  assert.notEqual(statusOf(`not the check: ${verdict}`), 0);
});

const GATES_STEP = 'Required PostgreSQL gates (platform, event access and API integration), side by side';

test('the three database gates run whole, side by side in one job, each command once', () => {
  const job = JOBS.get('test-db-gates'), text = job.lines.join('\n');
  assert.ok(job.lines.includes('    name: Test (database gates)'));
  assert.doesNotMatch(text, /matrix/u, 'one job, so no shard of a gate can be left out of it');
  // `--job 1/1` is every shard there is: the platform gate deals its own list out by the number each lane gives it and
  // refuses a run that misses a file of its shard, so its lanes together are every file once.
  const run = commandOf(job, GATES_STEP), lanes = Number(/^node \.github\/scripts\/lanes\.mjs --lanes ([1-9]) --job 1\/1$/u.exec(run[0])?.[1]);
  assert.ok(lanes >= 1);
  assert.deepEqual(run.slice(1), ['--image "$POSTGRES_IMAGE" --databases-from VENVIEWER_ --port 55477 --minutes 12 --logs "$RUNNER_TEMP/lanes"',
    '--beside "pnpm --filter @omnitwin/api run test:event-access-db"', '--beside "pnpm --filter @omnitwin/api run test:integration-db"',
    '-- pnpm --filter @omnitwin/api run test:platform-db --shard {shard}']);
  assert.deepEqual(shardsOfJob('1/1', lanes), upTo(lanes).map((shard) => `${shard}/${lanes}`));
  assert.ok(stepOf(job, GATES_STEP).some((line) => line.startsWith(LANES_IMAGE)), 'the lanes run the image pinned by its digest');
  // A database for each gate, at the lanes' own address; none is DATABASE_URL, which could name a real one.
  assert.equal(databasesNamed(Object.fromEntries(addressesOf(job, GATES_STEP)), 'VENVIEWER_', 55477).length, 3);
  assert.doesNotMatch(text, /^\s+DATABASE_URL:/mu);
  // Each gate's receipts are kept, whatever the gates did.
  const upload = stepOf(job, "Upload the gates' receipts");
  for (const gate of ['platform-db', 'event-access-db', 'integration-db']) assert.ok(upload.includes(`            packages/api/.test-results/${gate}/`), gate);
  assert.ok(upload.includes('        if: always()'));
});

test('the lint job lints every package, and the packages job tests every one but the two that have jobs of their own', () => {
  const lint = JOBS.get('lint').lines.filter((line) => /^ {8}run: /u.test(line));
  assert.equal(lint.at(-1), '        run: node .github/scripts/lint-in-parts.mjs');
  // The package that is cut in two runs both halves, and the command for the rest leaves out that one, the API and the web app alone.
  const [tool, ...commands] = commandOf(JOBS.get('test-packages'), 'Test (Vitest, every package but the API and the web app)');
  assert.equal(tool, 'node .github/scripts/side-by-side.mjs');
  assert.deepEqual(commands, [...[1, 2].map((shard) => `"pnpm --filter @omnitwin/reconstruction-foundry run test --shard=${shard}/2"`),
    '"pnpm -r --no-sort --workspace-concurrency=2 --no-bail --filter !@omnitwin/api --filter !@omnitwin/web --filter !@omnitwin/reconstruction-foundry run test"']);
});

const SURVEY_STEP = 'Did the survey tools, or a web file their tests read, change?';
/** The paths the survey tools job compares, read from its own `git diff` command. */
function surveyPaths() {
  const [, list] = /git diff --quiet "\$BASE_SHA" HEAD -- ([^;]+); then/u.exec(scriptOf(JOBS.get('survey-tools'), SURVEY_STEP)) ?? [];
  assert.notEqual(list, undefined, 'the step no longer names its paths where this reads them');
  return list.replaceAll('\\\n', ' ').split(/\s+/u).filter(Boolean);
}

test('the survey tools job looks at every file its proof of the Grand Hall reads, and at none that is gone', () => {
  // The proof compares the hall's settings with these modules of the web app. One that is not on the
  // list can change, or lose what the proof reads, and the red shows only in a later change to the tools.
  const proof = readFileSync(join(REPO_ROOT, 'tools/surveyed-rooms/prove-grand-hall.py'), 'utf8');
  const folder = 'packages/web/src/components/grand-hall';
  assert.ok(proof.includes(`web = os.path.join(repo, ${folder.split('/').map((part) => `"${part}"`).join(', ')})`), 'the proof keeps its modules elsewhere');
  const read = [...proof.matchAll(/os\.path\.join\(web, "([^"]+)"\)/gu)].map((match) => `${folder}/${match[1]}`);
  assert.ok(read.length > 0);
  // Every use of the folder is one of those, so none is read in a way this would miss.
  assert.equal([...proof.matchAll(/\bweb\b(?=[,)\]])/gu)].length, read.length, 'the proof reads the web app in a way this does not follow');
  // The furniture's lighting is tested against two records and a picture of the web app, each named in its test by its folders.
  const lighting = readFileSync(join(REPO_ROOT, 'tools/furniture-lighting/test_reflection_panorama.py'), 'utf8');
  const ofLighting = [...lighting.matchAll(/ROOT \/ "([^"]+)"/gu)].map((match) => match[1]);
  assert.ok(ofLighting.length > 0);
  assert.equal([...lighting.matchAll(/\bROOT\b/gu)].length, ofLighting.length + 1, 'that test reads the repository in a way this does not follow');
  assert.deepEqual(surveyPaths().sort(), ['tools/surveyed-rooms', 'tools/grand-hall-survey', 'tools/xgrids-xbag', 'tools/furniture-lighting',
    '.github/python-packages.txt', 'packages/web/src/components/surveyed-room/survey-record.ts', ...new Set([...read, ...ofLighting])].sort());
  for (const path of surveyPaths()) assert.ok(existsSync(join(REPO_ROOT, path)), `${path} is gone: the list watches nothing there`);
});

test('the workflow\'s own survey step runs the tests for each path it lists, and leaves them out for any other', (t) => {
  if (!needsBash(t)) return;
  const script = scriptOf(JOBS.get('survey-tools'), SURVEY_STEP);
  const origin = repository('record-scope-survey-'); t.after(origin.cleanup);
  origin.git('config', 'uploadpack.allowAnySHA1InWant', 'true');
  origin.git('remote', 'add', 'origin', pathToFileURL(origin.root).href);
  const fileIn = (path) => (/\.[a-z]+$/u.test(path) ? path : `${path}/README.md`);
  const other = 'packages/web/src/components/grand-hall/hall-walls.ts';
  const before = origin.commit(Object.fromEntries([...surveyPaths().map(fileIn), other].map((path) => [path, 'one\n'])), 'start');
  // As on a push to master: the first job names the last green commit before it.
  const runFor = (files, base = before) => {
    origin.git('checkout', '--quiet', '--detach', before);
    origin.commit(files, 'change');
    const result = runStep(script, origin.root, { GITHUB_EVENT_NAME: 'push', LAST_GREEN: base });
    assert.equal(result.status, 0, result.stderr);
    return result.outputs.run;
  };
  for (const path of surveyPaths()) assert.equal(runFor({ [fileIn(path)]: 'two\n' }), 'true', path);
  assert.equal(runFor({ [other]: 'two\n', 'docs/state/tasks.md': 'row\n' }), 'false');
  // With no commit to compare with, the tests run.
  for (const none of ['', '0'.repeat(40)]) assert.equal(runFor({ [other]: 'two\n' }, none), 'true');
});

test('the web app\'s shards are one number in the job and its run', () => {
  const job = JOBS.get('test-web'), text = job.lines.join('\n');
  const shards = shardsOf(job), count = shards.length;
  assert.deepEqual(shards, upTo(count));
  assert.ok(count >= 2);
  assert.ok(job.lines.includes(`    name: Test (web \${{ matrix.shard }}/${count})`));
  assert.ok(stepOf(job, `Test (Vitest, the web app, shard \${{ matrix.shard }} of ${count})`).includes(
    `        run: pnpm --filter @omnitwin/web run test --shard=\${{ matrix.shard }}/${count}`));
  // One command is sharded, and nothing else in the job names a shard total.
  assert.equal([...text.matchAll(/--shard[= ]/gu)].length, 1);
});

/** A line whose first key is `if`: quoted or not, and however it is indented or dashed. */
const FIRST_KEY_IS_IF = /^\s*(?:-\s+)*["']?if["']?\s*:/u;

// The reader of step conditions below takes one plain key to a line. A list of the ways YAML
// lets a key stand anywhere else never ends: tags, anchors, question-mark keys, braces and quoted
// spellings combine. So the rule says what a plain line is, and the workflow may hold nothing else.
// Outside a block of text (`|` or `>`), every line is blank, a comment, a plain key with its value,
// or a list item that is a plain key with its value or one plain or quoted value. No value starts
// an anchor, an alias or a tag. The only mapping in braces is an empty one: any other is refused
// on the line it opens on, whatever follows it. And a list in brackets is words and quoted values,
// closed on the line it opens on (`PLAIN_LIST`). So no later line can go on inside a mapping or a
// list, and a step's `if` can only be the first key of its own line, which is what the reader and
// its count see.
const UNPLAIN = ['a dash with nothing after it', 'a line that is not a plain key and its value', 'a list item that is not a plain value',
  'a value that is an anchor, an alias or a tag', 'a mapping in braces', 'a list in brackets that is not plain values on one line'];
const PLAIN_KEY = /^([A-Za-z_][A-Za-z0-9_-]*):(?:\s+(.*))?$/u;
const BLOCK_OF_TEXT = /^[|>](?:[+-]?[1-9]?|[1-9][+-]?)$/u;
const PLAIN_ITEM = /^(?:"[^"\\]*"|'[^']*'|[A-Za-z0-9_.\/$][^\s#]*)\s*(?:#.*)?$/u;

// A plain list in brackets: words and quoted values with commas between, closed on the line it opens
// on, and nothing else. A word is letters, digits, `_`, `.`, `/` and `-`, and starts with a letter, a
// digit or `_`. A quoted value holds no quote of its own kind, and in double quotes no backslash.
// Like the rule for a line, this says what is plain and does not try to follow YAML through the
// rest: a count of brackets was tried first, and YAML read a quote inside a word and a hash with no
// space before it in ways the count did not. So a list in a list, a key with its value, an
// expression outside quotes, an anchor, an alias, a tag, a tab and a comma left over are all refused.
const PLAIN_LIST_VALUE = String.raw`"[^"\\]*"|'[^']*'|[A-Za-z0-9_][A-Za-z0-9_.\/-]*`;
const PLAIN_LIST = new RegExp(String.raw`^\[ *(?:(?:${PLAIN_LIST_VALUE})(?: *, *(?:${PLAIN_LIST_VALUE}))* *)?\]$`, 'u');

/** The lines of a workflow that are not plain, as `line N: why`. */
function unplainLines(workflow) {
  const refused = [];
  let block = null; // the column a block of text's lines must stand beyond
  workflow.split('\n').forEach((raw, index) => {
    const indent = raw.length - raw.trimStart().length;
    const text = raw.trim();
    if (block !== null) {
      if (text === '' || indent > block) return;
      block = null;
    }
    if (text === '' || text.startsWith('#')) return;
    const refuse = (why) => { refused.push(`line ${index + 1}: ${why}`); };
    const dashed = /^-(?:\s|$)/u.test(text);
    const body = dashed ? text.slice(1).trimStart() : text;
    if (dashed && (body === '' || body.startsWith('#'))) { refuse(UNPLAIN[0]); return; }
    const key = PLAIN_KEY.exec(body);
    if (key === null) {
      if (!dashed) refuse(UNPLAIN[1]);
      else if (!PLAIN_ITEM.test(body)) refuse(UNPLAIN[2]);
      return;
    }
    const value = (key[2] ?? '').replace(/\s+#.*$/u, '').trim();
    if (BLOCK_OF_TEXT.test(value)) { block = indent + (text.length - body.length); return; }
    if (/^[&*!]/u.test(value)) { refuse(UNPLAIN[3]); return; }
    if ((value.startsWith('{') && value !== '{}') || (value.startsWith('[') && value.replace(/\$\{\{.*?\}\}/gu, '').includes('{'))) { refuse(UNPLAIN[4]); return; }
    if (value.startsWith('[') && !PLAIN_LIST.test(value)) refuse(UNPLAIN[5]);
  });
  return refused;
}

test('no step is skipped by a condition that nobody has looked at', () => {
  // A step with its own `if:` that answers false is skipped, and its job still succeeds. A
  // condition on a step that checks something would leave a green job that checked nothing, so
  // every step-level condition in the workflow is listed here, by job and step.
  const SCOPE_RAN = "steps.scope.outputs.run == 'true'";
  const NO_FIXTURES = "steps.capture-fixtures.outputs.cache-hit != 'true'";
  const expected = {
    changes: CHANGES_STEPS.filter(([, condition]) => condition !== null).map(([name, condition]) => [name, condition]),
    'native-image': [['Upload native image receipts', 'always()']],
    'test-db-gates': [["Upload the gates' receipts", 'always()']],
    // These two run after a failed step, never less often than without a condition.
    'test-api': [['Required PostgreSQL suites in this job ran', '${{ !cancelled() }}'], ['Upload API Vitest report and required-suite receipt', '${{ !cancelled() }}']],
    e2e: [['Stage capture fixtures (cache miss only)', NO_FIXTURES], ['Save staged capture fixtures', NO_FIXTURES],
      ['Bind CPU artifacts to this checkout and run attempt', 'always()'], ['Upload Playwright results and evidence', 'always()']],
    // The built-site job binds and uploads its evidence whatever its case did, as the shards do (T-965).
    'built-site': [['Bind the built-site artifacts to this checkout, run attempt and dist', 'always()'],
      ['Upload the built-site results and evidence', 'always()']],
    // The survey tools job decides by itself whether its tests are needed.
    'survey-tools': [['Install pnpm', SCOPE_RAN], ['Setup Node.js', SCOPE_RAN], ['Install dependencies', SCOPE_RAN], ['Setup Python', SCOPE_RAN],
      ['Python deps', SCOPE_RAN], ['Static, unit and gate tests (T0, T1, T4)', SCOPE_RAN],
      ["Tests of the decoder of the scanner's recordings", SCOPE_RAN], ["Tests of the furniture's lighting", SCOPE_RAN]],
    'gpu-scope': [['Preserve the scope decision', 'always()']],
    'gpu-required': [['Preserve GPU request and received evidence', 'always()']],
    // The gate downloads GPU evidence only inside the GPU scope, and then requires it.
    'browser-gate': [['Download required GPU evidence from this run attempt', "needs.browser-inventory.outputs.gpu_required == 'true'"],
      ['Preserve complete browser gate evidence', 'always()']],
  };
  const conditions = {};
  for (const [key, job] of JOBS) {
    let step = null;
    for (const line of job.lines) {
      if (line.startsWith('      - ')) step = /^ {6}- name: (.+)$/u.exec(line)?.[1] ?? '(a step with no name)';
      const condition = /^ {8}["']?if["']?\s*:\s*(.+)$/u.exec(line)?.[1];
      if (condition !== undefined) (conditions[key] ??= []).push([step, condition]);
    }
  }
  assert.deepEqual(conditions, expected);
  // No condition is written any other way: every line of the workflow whose first key is `if`
  // is a job's or one of these, and every line of the workflow is plain, so no key stands anywhere else.
  const jobLevel = [...JOBS.values()].filter((job) => job.condition !== null).length;
  assert.equal(WORKFLOW.split('\n').filter((line) => FIRST_KEY_IS_IF.test(line)).length, jobLevel + Object.values(expected).flat().length);
  assert.deepEqual(unplainLines(WORKFLOW), [], 'Write each step as a dash and its keys, one plain key to a line: the test that lists the '
    + 'step conditions reads them that way, and a condition it cannot see could skip a check unseen. A list in brackets holds words '
    + 'and simple quoted values on one line and nothing else: write any other list as a block, one item to a line.');
});

test('a workflow line that is not plain is refused, so no key can stand where the reader of step conditions does not look', () => {
  const head = ['jobs:', '  build:', '    steps:'];
  const lines = (...rows) => [...head, ...rows].join('\n');
  // Plain: comments, keys with their values, list items, an empty mapping, a list in brackets of words and
  // quoted values closed on its own line, and anything at all inside a block of text, where braces, stars,
  // ampersands and bangs are a command's.
  assert.deepEqual(unplainLines(lines('      # a note', '      - name: One', "        if: github.event_name == 'push'", '        run: |',
    '          { echo one; } && ls *.md', '          if not ok:', '          ? what', '', '          - { a: 1 }', '      - uses: actions/checkout@v5',
    '        with:', '          fetch-depth: 0', '      - run: test -f a && ! test -f b', '        shell: bash  # not sh', '    needs: [changes, gate-tooling]',
    '    permissions: {}', '    ports:', '      - 55476:5432', "      - 'release/**'", '    strategy:', '      matrix:', '        shard: [1, 2]',
    '        words: ["one ] two", three]', '        empty: []', "        back: ['one\\', two]", "        branches: ['release/[0-9]*']", '        after: [three, "one ] two"]',
    '        spaced: [ "one ] two" , three ]', '        hash: ["one#two", three]', '        runner: ["${{ matrix.os }}", self-hosted]', '        paths: [packages/web/src, tools_v2, 1.5, a-b]',
    '        shard: [3, 4]  # eight [of them', '        run: if [ -f a ]; then echo "[ok"; fi',
    '    env:', '      NAME: "a value: with a colon"', '      EXPRESSION: ${{ matrix.shard }}', '      FOLDED: >-', '        one', '        two')), []);
  const refused = {
    'a dash with nothing after it': [['      -', '        name: Extra', '        if: false'], ['      - # the step follows', '        name: Extra']],
    'a line that is not a plain key and its value': [
      ['      - name: Extra', '        &skip if: false'], ['      - name: Extra', '        !!str if: false'], ['      - name: Extra', '        ? if', '        : false'],
      ['      - name: Extra', '        ? "if"', '        : false'], ['      - name: Extra', '        "i\\u0066": false'], ['      - name: Extra', '        "if": false'],
      ['      - name: Extra', '        !!str "if": false'], ['      - name: Extra', '        &k "if": false'], ['      - name: Extra', '        <<: *skipped'],
      ['      - name: Extra', '        ? |-', '          if', '        : false'], ['      -', "        { name: Extra, if: \"github.event_name == 'push'\", run: echo }"],
      ['      - name: Extra', '        run: echo', '          and more'], ['---'],
      // A list in brackets on the line after its key, with a step in braces whose `if` is written with an escape.
      ['      [{name: Checkout, uses: actions/checkout@v5},', '       {name: Lint (ESLint), "i\\x66": "false", run: pnpm -r lint}]'],
    ],
    'a list item that is not a plain value': [
      ['      - { name: Extra, run: echo }'], ['      - {name: Lint (ESLint),', '        if: "false", run: pnpm -r lint}'], ['      - *checkout'], ['      - !!map { name: Extra, "if": false, run: echo }'], ['      - &s { name: Extra, "if": false, run: echo }'],
      ['    - - if: false'], ['      - "if": false'], ['      - some words: here'], ['      - [a, b]'], ['      - { ? if : false, run: echo }'],
    ],
    'a value that is an anchor, an alias or a tag': [['  other: *build'], ['      - name: &name Extra'], ['      - name: Extra', '        if: !!bool false']],
    // A mapping in braces is refused on the line it opens on, whatever follows it, so one that closes on a later line is too.
    'a mapping in braces': [['      - name: Extra', '        with: { fetch-depth: 0 }'], ['      - name: Extra', '        with: { "if": false }'], ['    steps: [{ name: Extra, run: echo }]'],
      ['      - name: Extra', '        with: {', '          fetch-depth: 0 }'], ['  lint:', '    steps: [{name: Lint (ESLint),', '      if: "false", run: pnpm -r lint}]']],
    // A list that goes on to a later line lets that line hold a step in braces behind a plain key: the reader
    // sees `run:` and never the `if`. So the list must close where it opened, and be nothing YAML could read
    // otherwise than as it looks.
    'a list in brackets that is not plain values on one line': [
      ['  lint:', '    steps: [', '      uses: actions/checkout@v5, {name: Install pnpm, uses: pnpm/action-setup@v4.4.0},', '      run: echo lint, {name: Lint (ESLint), if: "false", run: pnpm -r lint}]'],
      ['    needs: [changes,', '      gate-tooling]'],
      ['  lint:', '    steps: [uses: actions/checkout@v5, [x]', '      , run: echo lint, {name: Lint (ESLint), if: "false", run: pnpm -r lint}]'],
      ['    needs: [changes, "gate-tooling]"'], ['    needs: ["changes \\"]'], ["    needs: ['changes'']"], ['    needs: [changes]]'],
      // A quote opens a quoted value only where a value starts. Inside a plain word it is a letter to YAML, so the
      // brackets after it count there, and a count that took it for a quote would miss them: such a line is refused.
      ["    steps: [run: echo it's, [x, y'z]", '      , run: echo lint, {name: Lint (ESLint), if: "false", run: pnpm -r lint}]'],
      ['    steps: [run: echo 6"x4, [x, y"z]', '      , run: echo lint, {name: Lint (ESLint), if: "false", run: pnpm -r lint}]'],
      ["    needs: [a'b, [c'd]", '      , e]'], ["    needs: [a:'b ]', c]"],
      // Nothing but space may follow the bracket that closes the list.
      ['    needs: [changes] gate'], ['    needs: [a]] [', '      b]'],
      // A hash is a comment to YAML wherever a value could start or has just ended, with or without a space
      // before it, so what follows it on the line is not read and the list stays open.
      ['  lint:', '    steps: [#]', '      run: echo lint, {name: Lint (ESLint), if: "false", run: pnpm -r lint}]'],
      ['  lint:', '    steps: [uses: actions/checkout@v5,# then]', '      run: echo lint, {name: Lint (ESLint), if: "false", run: pnpm -r lint}]'],
      ["    needs: [''#]"], ['    needs: [[]#x]'], ['    needs: [a#b]'],
      // A plain list holds words and quoted values and nothing else: no list in a list, no key with its value, no
      // quote or backslash inside a quoted value, no anchor, alias or tag, no expression outside quotes, no tab,
      // no comma left over.
      ['        pairs: [[1, 2], [3, 4]]'], ['        escaped: ["one \\" ] two", three]'], ["        single: ['it''s ] here', four]"], ['        pair: [name: "one ] two"]'],
      ['    steps: [run: echo, if: false]'], ['    needs: [*a]'], ['    needs: [!!str a]'], ['    needs: [&a b]'], ['    ports: [55476:5432]'],
      ['    runs-on: [self-hosted, ${{ matrix.os }}]'], ['    needs: [a,\tb]'], ['    needs: [a, b,]'], ['    needs: [a b]'], ['    needs: [.hidden]'], ['    needs: [-a]'],
      // A second list after the first, a quote inside a word, and a backslash before the quote that would close a value.
      ['    needs: [changes] [gate]'], ["    needs: [it's, fine]"], ['    needs: ["a\\", b]'],
    ],
  };
  for (const [what, cases] of Object.entries(refused)) {
    for (const rows of cases) {
      const found = unplainLines(lines(...rows));
      assert.ok(found.some((row) => row.endsWith(`: ${what}`)), `${what}: ${JSON.stringify(rows)} gave ${JSON.stringify(found)}`);
    }
  }
  // Each refusal has its cases here.
  assert.deepEqual(Object.keys(refused).sort(), [...UNPLAIN].sort());
  // A sibling key after a block of text is read again as a key, also where the dash has two spaces.
  assert.deepEqual(unplainLines(lines('      -  run: |', '           echo one', '         "if": false')).length, 1);
  assert.deepEqual(unplainLines(lines('      - run: |', '          echo one', '        if: false')), []);

  // A line whose first key is `if` is counted however it is indented, dashed or quoted.
  for (const line of ['        if: false', '      - if: false', '      -  if: false', '    - - if: false', '        "if": false', "        'if' : false", 'if: false']) {
    assert.ok(FIRST_KEY_IS_IF.test(line), line);
  }
  for (const line of ['        run: if [ -f a ]; then exit 1; fi', '          if not ok:', '        name: what if: this', '        iffy: false', '        elif: false']) {
    assert.ok(!FIRST_KEY_IS_IF.test(line), line);
  }
});
