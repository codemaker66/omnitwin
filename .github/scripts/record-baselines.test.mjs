import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import RecordedCases, { judgeRecording, picturesIn } from './recorded-cases.mjs';
import { canRunSteps, readWorkflow, runStep, workflowText } from './workflow-steps.mjs';

const JOB = readWorkflow(workflowText('record-baselines.yml')).jobs.get('record');

// ---------------------------------------------------------------------------------------------
// The rule
// ---------------------------------------------------------------------------------------------

const picture = (name) => ({ category: 'expect', title: `Expect "toHaveScreenshot(${name})"`, steps: [] });
const other = { category: 'expect', title: 'Expect "toBeVisible"', steps: [] };
const one = (file, line, more = {}) => ({ file: `/work/packages/web/e2e/${file}.spec.ts`, lines: [line, 9, 0], title: `case ${line}`, ran: true, pictures: 1, ...more });

test('a picture is counted wherever it is compared, and nothing else is', () => {
  assert.equal(picturesIn([]), 0);
  assert.equal(picturesIn([other, { category: 'test.step', title: 'toHaveScreenshot, in words', steps: [other] }]), 0);
  assert.equal(picturesIn([picture('a.png'), { category: 'test.step', title: 'the page', steps: [{ category: 'hook', title: 'x', steps: [picture('b.png')] }, picture('c.png')] },
    { category: 'expect', title: 'Expect "toMatchSnapshot(d.png)"' }]), 4);
});

test('a recording stands when every case that was asked for ran and compared a picture', () => {
  const cases = [one('desk', 20), one('desk', 40, { pictures: 2 }), one('tour', 12)];
  assert.deepEqual(judgeRecording(['e2e/desk.spec.ts', 'e2e/tour.spec.ts:12'], cases), { wrong: [], pictures: 4, cases: 3 });
  // A line may be that of a whole group of cases.
  assert.deepEqual(judgeRecording(['e2e/desk.spec.ts:9'], cases.slice(0, 2)).wrong, []);
});

test('a case that was skipped, or compared nothing, is named', () => {
  const skipped = one('diary', 41, { ran: false, pictures: 0 });
  assert.deepEqual(judgeRecording(['e2e/diary.spec.ts'], [skipped]).wrong, ['diary.spec.ts:41 (case 41) did not run: it was skipped']);
  // One among others that did what was asked is no less missing for it.
  assert.deepEqual(judgeRecording(['e2e/desk.spec.ts', 'e2e/diary.spec.ts'], [one('desk', 20), skipped, one('desk', 40, { pictures: 0 })]).wrong,
    ['diary.spec.ts:41 (case 41) did not run: it was skipped', 'desk.spec.ts:40 (case 40) compared no picture']);
});

test('a request that no case answers is named, though others were answered', () => {
  assert.deepEqual(judgeRecording(['e2e/desk.spec.ts', 'e2e/tour.spec.ts:99', 'e2e/gone.spec.ts'], [one('desk', 20), one('tour', 12)]).wrong,
    ['e2e/tour.spec.ts:99 names no case', 'e2e/gone.spec.ts names no case']);
  // Playwright reads a file's name as a pattern: another file that it takes for it does not count.
  assert.deepEqual(judgeRecording(['e2e/a.b.spec.ts'], [one('axb', 3)]).wrong, ['e2e/a.b.spec.ts names no case']);
  assert.deepEqual(judgeRecording([], []).wrong, ['no case ran']);
});

/** Runs the reporter as Playwright does, on cases that are made up, and gives what it answers, prints and hands on. */
function reported(tests, specs, status = 'passed') {
  const folder = mkdtempSync(join(tmpdir(), 'recorded-cases-')), output = join(folder, 'output'), printed = [];
  const before = { write: process.stdout.write, SPECS: process.env.SPECS, GITHUB_OUTPUT: process.env.GITHUB_OUTPUT };
  writeFileSync(output, '');
  Object.assign(process.env, { SPECS: specs, GITHUB_OUTPUT: output });
  process.stdout.write = (text) => { printed.push(text); return true; };
  try {
    const reporter = new RecordedCases();
    assert.equal(reporter.printsToStdio(), false);
    reporter.onBegin({}, { allTests: () => tests });
    const answer = reporter.onEnd({ status });
    return { answer, printed: printed.join(''), handedOn: readFileSync(output, 'utf8') };
  } finally {
    process.stdout.write = before.write;
    for (const name of ['SPECS', 'GITHUB_OUTPUT']) { if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name]; }
    rmSync(folder, { recursive: true, force: true });
  }
}

test('the reporter fails such a run, and says of a good one what was compared', () => {
  const root = { parent: undefined }, group = { location: { line: 7 }, parent: root };
  const ran = (line, status, steps) => ({ title: 'the desk', location: { file: 'C:\\path\\to\\packages\\web\\e2e\\desk.spec.ts', line }, parent: group, results: [{ status: 'failed', steps: [] }, { status, steps }] });
  const good = reported([ran(20, 'passed', [picture('a.png')])], 'e2e/desk.spec.ts:7');
  assert.deepEqual(good, { answer: undefined, printed: '', handedOn: 'compared=1 picture of 1 case\n' });
  for (const [bad, why] of [[ran(20, 'skipped', []), 'did not run: it was skipped'], [ran(20, 'passed', [other]), 'compared no picture']]) {
    const refused = reported([ran(30, 'passed', [picture('a.png')]), bad], 'e2e/desk.spec.ts');
    assert.deepEqual([refused.answer, refused.handedOn], [{ status: 'failed' }, '']);
    assert(refused.printed.startsWith(`::error::desk.spec.ts:20 (the desk) ${why}\nNothing of this recording is kept: `), refused.printed);
  }
  assert.deepEqual(reported([ran(20, 'failed', [])], 'e2e/desk.spec.ts', 'failed'), { answer: undefined, printed: '', handedOn: '' });
});

// ---------------------------------------------------------------------------------------------
// The workflow
// ---------------------------------------------------------------------------------------------

test('no recording is made on master, on main or on a release branch', (t) => {
  if (!canRunSteps(t)) return;
  const answer = (BRANCH, SPECS = 'e2e/twin-visual.spec.ts:504') => runStep(JOB.step('Validate the request'), { env: { BRANCH, SPECS } });
  for (const branch of ['claude/new-look', 'fix/release-notes', 'releases/none', 'my-release/1']) assert.equal(answer(branch).status, 0, branch);
  for (const branch of ['master', 'main', 'release/2026-12', 'release/a/b', 'release', 'a/../master', '-x', '']) {
    const refused = answer(branch);
    assert.equal(refused.status, 1, branch); assert(refused.stdout.includes(`::error::Refusing to record on branch '${branch}'.`));
  }
  assert.equal(answer('claude/new-look', 'e2e/x.spec.ts; ls').status, 1);
});

test('the recording is held to that rule, and the rule is taken from the branch the workflow was started on', (t) => {
  const names = JOB.steps.map((step) => step.name);
  const [take, record, commit] = ['Take the rule for a recording from the branch this was started on', 'Record the named cases', 'Commit the changed baselines'];
  assert.deepEqual([take, record, commit].map((name) => names.indexOf(name) > names.indexOf('Checkout the branch')), [true, true, true]);
  assert.deepEqual(names.slice(-2), [record, commit]);
  // A step without a condition of its own runs only when all before it went well: a refused recording commits nothing.
  assert.deepEqual([JOB.step(record).id, JOB.step(record).condition, JOB.step(commit).condition], ['record', null, null]);
  assert.match(JOB.step(record).run, /^ *xvfb-run --auto-servernum pnpm exec playwright test "\$\{cases\[@\]\}" --update-snapshots=all --reporter=line,"\$RUNNER_TEMP\/recorded-cases\.mjs"$/mu);
  assert.deepEqual([JOB.step(record).env.SPECS, JOB.step(commit).env.COMPARED], ['${{ inputs.specs }}', '${{ steps.record.outputs.compared }}']);
  if (!canRunSteps(t)) return;
  const taken = runStep(JOB.step(take), { env: { GITHUB_SHA: 'a'.repeat(40), RUNNER_TEMP: '.' }, keep: 'recorded-cases.mjs',
    programs: { git: `case "$1" in show) echo "the rule at $2";; fetch) [ "\${@: -1}" = ${'a'.repeat(40)} ];; esac` } });
  assert.deepEqual([taken.status, taken.kept], [0, `the rule at ${'a'.repeat(40)}:.github/scripts/recorded-cases.mjs\n`]);
});

test('"no baseline changed" is said with what was compared, or not at all', (t) => {
  if (!canRunSteps(t)) return;
  const step = JOB.step('Commit the changed baselines');
  const commit = (COMPARED) => runStep(step, { env: { BRANCH: 'claude/new-look', SPECS: 'e2e/a.spec.ts', RUN_URL: 'https://example.com', COMPARED }, programs: { git: '[ "$1" = status ]' } });
  const same = commit('2 pictures of 2 cases');
  assert.deepEqual([same.status, same.stdout], [0, 'No baseline changed: 2 pictures of 2 cases drawn again, and all as they were. Nothing to commit.\n']);
  const unknown = commit('');
  assert.equal(unknown.status, 1); assert(!unknown.stdout.includes('No baseline changed'));
});

test('changed pictures are committed and pushed to the branch, and nothing else ever is', (t) => {
  if (!canRunSteps(t)) return;
  const root = mkdtempSync(join(tmpdir(), 'record-baselines-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const origin = join(root, 'origin.git'), work = join(root, 'work'), folder = join(work, 'packages/web/e2e/desk.spec.ts-snapshots');
  const git = (...args) => execFileSync('git', args, { cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  mkdirSync(folder, { recursive: true });
  execFileSync('git', ['init', '--quiet', '--bare', origin]);
  git('init', '--quiet'); git('remote', 'add', 'origin', origin); git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(folder, 'a.png'), 'old'); writeFileSync(join(work, 'README'), 'x');
  git('add', '.'); git('-c', 'user.name=Somebody', '-c', 'user.email=somebody@example.com', 'commit', '--quiet', '-m', 'start');
  const step = JOB.step('Commit the changed baselines');
  const env = { BRANCH: 'claude/new-look', SPECS: 'e2e/desk.spec.ts', RUN_URL: 'https://example.com', COMPARED: '1 picture of 1 case', WORK: work.replaceAll('\\', '/') };
  const commit = () => runStep({ run: `cd "$WORK"\n${step.run}` }, { env });
  writeFileSync(join(folder, 'a.png'), 'new'); writeFileSync(join(work, 'README'), 'changed as well');
  assert.equal(commit().status, 1); assert.equal(git('rev-list', '--count', 'HEAD'), '1');
  writeFileSync(join(work, 'README'), 'x');
  const pushed = commit();
  assert.equal(pushed.status, 0, pushed.stdout + pushed.stderr);
  assert.equal(git('show', '--format=', '--name-only', 'HEAD'), 'packages/web/e2e/desk.spec.ts-snapshots/a.png');
  assert.equal(git('ls-remote', 'origin', 'refs/heads/claude/new-look').slice(0, 40), git('rev-parse', 'HEAD'));
});
