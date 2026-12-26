import assert from 'node:assert/strict';
import test from 'node:test';
import { GitHubReader, REPOSITORY } from '../gpu/hosted-gate.mjs';
import { inWords, judge, minutes, servedWebBuild, webBuilds } from './served-web-build.mjs';
import { canRunSteps, readWorkflow, runStep, workflowText } from './workflow-steps.mjs';

const at = (letter) => letter.repeat(40);
const [A, B, C] = ['a', 'b', 'c'].map(at);
const RECEIPT = readWorkflow(workflowText('production-receipt.yml'));

// ---------------------------------------------------------------------------------------------
// Which web build is served
// ---------------------------------------------------------------------------------------------

const build = (sha, state, id = 1) => ({ id, sha, state, at: '2026-12-25T10:00:00Z' });

test('the newest deployment that succeeded is the one that is served', () => {
  assert.equal(judge([build(A, 'success')], A).verdict, 'same');
  assert.equal(judge([build(B, 'failure'), build(A, 'success')], A).verdict, 'same');
  // A deployment on its way changes nothing for the pages that are served meanwhile.
  assert.equal(judge([build(B, 'in_progress'), build(A, 'success')], A).verdict, 'same');
  assert.equal(judge([build(A, 'success', 2), build(A, 'inactive', 1)], A).served.id, 2);
});

test('a commit whose build is not served is never called served: there is something to wait for, or there is not', () => {
  for (const state of [null, 'queued', 'pending', 'in_progress']) assert.equal(judge([build(B, state), build(A, 'success')], B).verdict, 'wait', String(state));
  assert.equal(judge([build(A, 'success')], B).verdict, 'wait');
  for (const state of ['failure', 'error', 'inactive']) assert.equal(judge([build(B, state), build(A, 'success')], B).verdict, 'other', state);
  // A newer release took its place.
  assert.equal(judge([build(B, 'success'), build(A, undefined)], A).verdict, 'other');
  assert.equal(judge([build(A, 'failure')], A).verdict, 'none');
  assert.equal(judge([], A).verdict, 'wait');
});

const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
const deployment = (id, sha, login = 'vercel[bot]') => ({ id, sha, creator: { login }, created_at: `2026-12-25T1${id}:00:00Z` });

/** A stand-in GitHub: `moments` are its deployments, newest first, at each look; the last one stays. `history` is one line of
 *  commits, oldest first; a commit that is not on it is on no line with them. */
function gitHub(moments, fault = () => undefined, history = [A, B, C]) {
  const clock = { ms: 1_800_000_000_000 }, reads = [], notes = [];
  let look = -1;
  const fetcher = async (url) => {
    const { pathname, searchParams } = new URL(url), path = pathname.replace(`/repos/${REPOSITORY}/`, '');
    reads.push(path);
    const fails = fault(path, reads.length);
    if (fails !== undefined) return fails;
    const compared = /^compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/u.exec(path);
    if (compared !== null) {
      const [from, to] = [history.indexOf(compared[1]), history.indexOf(compared[2])];
      return reply(from === -1 || to === -1 ? { status: 'diverged', merge_base_commit: { sha: 'f'.repeat(40) } }
        : { status: to > from ? 'ahead' : to < from ? 'behind' : 'identical', merge_base_commit: { sha: history[Math.min(from, to)] } });
    }
    if (path === 'deployments') { look++; assert.equal(searchParams.get('environment'), 'Production'); }
    const now = moments[Math.min(look, moments.length - 1)];
    if (path === 'deployments') return reply(now.map(({ state, ...one }) => one));
    const { state } = now.find((one) => path === `deployments/${one.id}/statuses`);
    return reply(state === null ? [] : [{ state }]);
  };
  return { clock, reads, notes, with: { api: new GitHubReader('a-token', fetcher), now: () => clock.ms, sleep: async (ms) => { clock.ms += ms; }, note: (line) => { notes.push(line); } } };
}

test('only Vercel\'s own deployments are the web\'s, and no more states are read than are needed', async () => {
  const github = gitHub([[{ ...deployment(5, B, 'somebody'), state: 'success' }, { ...deployment(4, C, 'railway-app[bot]'), state: 'success' },
    { ...deployment(3, B), state: 'failure' }, { ...deployment(2, A), state: 'success' }, { ...deployment(1, C), state: 'inactive' }]]);
  assert.deepEqual((await webBuilds((path) => github.with.api.get(path))).map(({ id, state }) => [id, state]), [[3, 'failure'], [2, 'success'], [1, undefined]]);
  assert.deepEqual(github.reads, ['deployments', 'deployments/3/statuses', 'deployments/2/statuses']);
});

test('a build on its way is waited for, as long as was asked and no longer', async () => {
  const before = { ...deployment(1, A), state: 'success' };
  const arrives = gitHub([[before], [{ ...deployment(2, B), state: null }, before], [{ ...deployment(2, B), state: 'success' }, before]]);
  const answer = await servedWebBuild({ commit: B, waitMinutes: 10 }, arrives.with);
  assert.deepEqual([answer.verdict, answer.served.id, arrives.clock.ms - 1_800_000_000_000, arrives.notes.length], ['same', 2, 30_000, 1]);
  const never = gitHub([[{ ...deployment(2, B), state: 'in_progress' }, before]]);
  const late = await servedWebBuild({ commit: B, waitMinutes: 2 }, never.with);
  assert.deepEqual([late.verdict, late.served.sha, never.clock.ms - 1_800_000_000_000], ['wait', A, 120_000]);
  // However often it looks, it asks once what stands in the build that is served.
  assert.equal(never.reads.filter((path) => path.startsWith('compare/')).length, 1);
  const replaced = gitHub([[{ ...deployment(2, C), state: 'success' }, before]], undefined, [A, B]);
  assert.equal((await servedWebBuild({ commit: A, waitMinutes: 20 }, replaced.with)).verdict, 'other');
  assert.equal(replaced.clock.ms, 1_800_000_000_000);
});

test('a later release that holds the commit counts for it at once, one before it or beside it never', async () => {
  const served = (sha) => [[{ ...deployment(2, sha), state: 'success' }, { ...deployment(1, A), state: 'success' }]];
  for (const [commit, live, verdict] of [[A, B, 'later'], [A, C, 'later'], [B, C, 'later'], [B, B, 'same'], [C, B, 'wait'], [B, A, 'wait']]) {
    const github = gitHub(served(live)), answer = await servedWebBuild({ commit, waitMinutes: 0 }, github.with);
    assert.deepEqual([answer.verdict, answer.served.sha], [verdict, live], `${commit[0]} while ${live[0]} is live`);
  }
  assert.equal((await servedWebBuild({ commit: B, waitMinutes: 0 }, gitHub(served(C), undefined, [A, B]).with)).verdict, 'wait');
  // It waits for no build of its own once a later one is live: that may never have been made.
  const github = gitHub(served(B));
  assert.equal((await servedWebBuild({ commit: A, waitMinutes: 20 }, github.with)).verdict, 'later');
  assert.equal(github.clock.ms, 1_800_000_000_000);
  const odd = gitHub(served(B), (path) => (path.startsWith('compare/') ? reply({}) : undefined));
  await assert.rejects(servedWebBuild({ commit: A, waitMinutes: 0 }, odd.with), /no comparison/u);
});

test('a GitHub that does not answer names no build', async () => {
  const github = gitHub([[{ ...deployment(1, A), state: 'success' }]], () => reply({ message: 'refused' }, 403));
  await assert.rejects(servedWebBuild({ commit: A, waitMinutes: 0 }, github.with), /GitHub read failed \(403\)/u);
  const once = gitHub([[{ ...deployment(1, A), state: 'success' }]], (_, count) => (count === 1 ? reply({}, 502) : undefined));
  assert.equal((await servedWebBuild({ commit: A, waitMinutes: 0 }, once.with)).verdict, 'same');
  const odd = gitHub([[]], () => reply({ deployments: [] }));
  await assert.rejects(servedWebBuild({ commit: A, waitMinutes: 0 }, odd.with), /no list of deployments/u);
});

test('the receipt says which build it was, and does not say it of a build that is not known', () => {
  const served = build(A, 'success', 7);
  // Whoever reads the receipt after a release was taken back by hand has to see what it cannot know.
  const byHand = 'That somebody has put an older build back by hand in Vercel does not show there';
  assert.equal(inWords({ verdict: 'same', served, commit: A }), `- the web build these pages are from, by GitHub's list of deployments: \`${A}\` (Vercel's deployment 7, made 2026-12-25T10:00:00Z), the commit this receipt is for. ${byHand}`);
  for (const verdict of ['wait', 'other']) assert.equal(inWords({ verdict, served, commit: B }), `- the web serves another build, by GitHub's list of deployments: \`${A}\` (Vercel's deployment 7, made 2026-12-25T10:00:00Z), not \`${B}\`, the commit this receipt is for. ${byHand}`);
  assert.equal(inWords({ verdict: 'later', served, commit: B }), `- the web serves a later release, by GitHub's list of deployments: \`${A}\` (Vercel's deployment 7, made 2026-12-25T10:00:00Z), which holds \`${B}\`, the commit this receipt is for. ${byHand}`);
  for (const verdict of ['wait', 'none']) assert.match(inWords({ verdict, served: null, commit: B }), /^- the web build is not known: /u);
});

test('minutes to wait are read as people write them', () => {
  assert.deepEqual(['0', '00', '8', '08', '010', '20', '020'].map(minutes), [0, 0, 8, 8, 10, 20, 20]);
  for (const text of ['', '21', '100', '-1', '1.5', '0x9', ' 8', '8\n', 'ten']) assert.throws(() => minutes(text), /0 to 20/u, JSON.stringify(text));
});

// ---------------------------------------------------------------------------------------------
// The workflow
// ---------------------------------------------------------------------------------------------

test('the browser job names the build before it opens a page and after the last one, and takes no picture of another', () => {
  const { steps } = RECEIPT.jobs.get('browser');
  const names = steps.map((step) => step.name);
  const [before, after] = ['Which web build is served, before the pages are opened?', 'Which web build is served, now that the pages were looked at?'];
  assert.deepEqual(names.slice(names.indexOf(before)), [before, 'Run the production route pass', 'Photograph the public pages', after, 'Say whether the route pass kept its report', 'Keep the evidence']);
  const job = RECEIPT.jobs.get('browser');
  assert.deepEqual([job.step(before).id, job.step(before).condition, job.step('Run the production route pass').condition], ['build', null, null]);
  for (const name of ['Photograph the public pages', after, 'Say whether the route pass kept its report'])
    assert.equal(job.step(name).condition, "${{ !cancelled() && steps.build.outcome == 'success' }}", name);
  for (const [name, wait] of [[before, '"$WAIT_MINUTES"'], [after, '0']]) {
    const { run, env } = job.step(name);
    assert.match(run, /^set -o pipefail\n/u);
    assert(run.includes(`node receipt-scripts/.github/scripts/served-web-build.mjs --commit "$EXPECTED_SHA" --wait-minutes ${wait} --output production-evidence/`), name);
    assert.deepEqual([env.EXPECTED_SHA, env.GH_TOKEN], ['${{ needs.choose.outputs.sha }}', '${{ github.token }}']);
  }
  // The commit under test may be older than these scripts, so they come from the branch the receipt was started on.
  assert.deepEqual(job.step("Checkout the receipt's own scripts").with, { path: 'receipt-scripts', 'persist-credentials': 'false', 'sparse-checkout': '.github' });
  assert.deepEqual(RECEIPT.permissions, { contents: 'read', deployments: 'read', statuses: 'read' });
});

test('the commit a scheduled receipt is for and the build it then finds are chosen alike', async (t) => {
  if (!canRunSteps(t)) return;
  // As `gh api … --jq` would print it: Vercel's own deployments, and the state of each.
  const moment = [{ ...deployment(4, C), state: 'in_progress' }, { ...deployment(3, B), state: 'failure' }, { ...deployment(2, A), state: 'success' }, { ...deployment(1, C), state: 'success' }];
  const gh = [`case "$*" in`, ...moment.map((one) => `  *deployments/${one.id}/statuses*) echo ${one.state};;`), `  *deployments\\?*) printf '${moment.map((one) => `${one.id}\\t${one.sha}\\n`).join('')}';;`, 'esac'].join('\n');
  const chosen = runStep(RECEIPT.jobs.get('choose').step('Choose the commit this receipt reads'), { programs: { gh, curl: 'exit 22', jq: 'exit 0' },
    env: { ASKED: 'deployed', BRANCH_HEAD: B, REPOSITORY, API: 'https://api.example.com', GITHUB_REF_NAME: 'master' } });
  assert.deepEqual([chosen.status, chosen.outputs.sha], [0, A], chosen.stderr);
  assert.equal((await servedWebBuild({ commit: chosen.outputs.sha, waitMinutes: 0 }, gitHub([moment]).with)).verdict, 'same');
});

const READ = RECEIPT.jobs.get('receipt').step('Read what production reports');
/** Runs the receipt's reading step on a production that is made up. `codes` are the answers by address; what is not there does not answer. */
function receipt({ codes = {}, version = A, clock = [0], ...env } = {}) {
  const answers = { 'https://api.example.com/health/ready': '200', 'https://api.example.com/health/worker': '200', 'https://web.example.com/': '200', ...codes };
  const curl = [`for url; do :; done`, `case "$*" in *health/version*) echo '{"gitSha":"${version}"}'; exit 0;; esac`, 'code=000', 'case "$url" in',
    ...Object.entries(answers).map(([url, code]) => `  ${url}) code=${code};;`), 'esac', `case "$*" in *redirect_url*) printf '%s ' "$code";; *) printf '%s' "$code";; esac`, '[ "$code" != 000 ]'].join('\n');
  const gh = `case "$*" in *compare/*) echo ${version === A ? 'identical' : 'diverged'};; *deployments*) echo '[]';; esac`;
  // The wait itself is not lived through: `clock` is the seconds that have passed each time the step looks at it.
  const [sleep, date] = ['echo "$1" >> slept', `echo . >> looked; seconds=(${clock.join(' ')}); echo $((1000 + seconds[$(wc -l < looked) - 1]))`];
  const result = runStep(READ, { programs: { curl, gh, sleep, date }, keep: 'slept', env: { EXPECTED_SHA: A, WAIT_MINUTES: '0', ROUTE_CHECKS: '', WEB_ROUTE_CHECKS: '', REPOSITORY,
    API: 'https://api.example.com', WEB: 'https://web.example.com', ...env } });
  return { ...result, waits: (result.kept ?? '').split('\n').length - 1 };
}

test('a healthy production passes, and a route that answers as expected is said to', (t) => {
  if (!canRunSteps(t, 'jq')) return;
  const well = receipt({ codes: { 'https://api.example.com/venues/x/rules': '401', 'https://web.example.com/landing': '307' }, ROUTE_CHECKS: '401:/venues/x/rules', WEB_ROUTE_CHECKS: '307:/landing' });
  assert.equal(well.status, 0, well.stdout + well.stderr);
  assert.match(well.summary, /- \/venues\/x\/rules: 401, as expected\n/u); assert.match(well.summary, /- \/landing: 307, as expected\n/u);
  const wrong = receipt({ codes: { 'https://web.example.com/landing': '200' }, WEB_ROUTE_CHECKS: '307:/landing' });
  assert.equal(wrong.status, 1); assert.match(wrong.summary, /- \/landing: 200, expected 307\n/u);
});

test('an expected status of 000 is refused in plain words: a site that is down would answer it', (t) => {
  if (!canRunSteps(t, 'jq')) return;
  for (const variable of ['ROUTE_CHECKS', 'WEB_ROUTE_CHECKS']) for (const status of ['000', '099', '600']) {
    const down = receipt({ [variable]: `${status}:/pricing` });
    assert.equal(down.status, 1, `${variable} ${status}`);
    assert(down.summary.includes(`- \`${status}:/pricing\` cannot be checked: no answer has the status ${status}, and 000 only stands for no answer at all\n`), down.summary);
    assert(!down.summary.includes('as expected'));
  }
  // A real status is not met by silence, and a check that is none is still called that.
  assert.match(receipt({ WEB_ROUTE_CHECKS: '200:/pricing' }).summary, /- \/pricing: 000, expected 200\n/u);
  const none = receipt({ ROUTE_CHECKS: '40:/x', WEB_ROUTE_CHECKS: 'pricing' });
  assert.equal(none.status, 1); assert.match(none.summary, /- `40:\/x` is not STATUS:PATH\n/u); assert.match(none.summary, /- `pricing` is not STATUS:PATH\n/u);
});

test('minutes with a zero in front are minutes: 08 is eight and 020 is twenty', (t) => {
  if (!canRunSteps(t, 'jq')) return;
  // The API reports another commit all along: a second before the time is up the step waits once more, and then it ends.
  for (const [text, wait] of [['0', 0], ['1', 1], ['08', 8], ['020', 20]]) {
    const late = receipt({ version: B, WAIT_MINUTES: text, clock: wait === 0 ? [0, 0] : [0, wait * 60 - 1, wait * 60] });
    assert.deepEqual([late.status, late.waits], [1, wait === 0 ? 0 : 1], `${text}: ${late.stdout}${late.stderr}`);
    assert.match(late.summary, /- the running build does not contain the expected commit/u);
  }
  for (const bad of ['', '21', '021', '100', '8m', '-1', '0x8']) {
    const refused = receipt({ WAIT_MINUTES: bad });
    assert.equal(refused.status, 1, bad); assert.match(refused.stdout, /::error::wait-minutes must be 0 to 20/u); assert.equal(refused.summary, '');
  }
});
