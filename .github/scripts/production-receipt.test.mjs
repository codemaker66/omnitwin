import assert from 'node:assert/strict';
import test from 'node:test';
import { GitHubReader, REPOSITORY } from '../gpu/hosted-gate.mjs';
import { asked, inWords, judge, minutes, servedWebBuild, webBuilds } from './served-web-build.mjs';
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

test('a newer build of which nobody can tell whether it is served leaves no build named', () => {
  const doubtful = build(B, 'unclear', 2);
  for (const commit of [A, B, C, null]) assert.deepEqual(judge([doubtful, build(A, 'success')], commit), { verdict: 'unclear', served: build(A, 'success'), doubt: doubtful });
  assert.equal(judge([doubtful], A).verdict, 'unclear');
  // One before the build that is served is over, whatever is said of it.
  assert.equal(judge([build(B, 'success'), build(A, 'unclear')], B).verdict, 'same');
});

test('without a commit the question is which build is served', () => {
  assert.deepEqual(judge([build(B, 'in_progress'), build(A, 'success')], null), { verdict: 'same', served: build(A, 'success') });
  assert.deepEqual(judge([build(B, 'failure')], null), { verdict: 'none', served: null });
});

const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
const deployment = (id, sha, login = 'vercel[bot]') => ({ id, sha, creator: { login }, created_at: `2026-12-25T1${id}:00:00Z` });
/** What Vercel's status on a commit says while GitHub has this of its deployment. */
const ALSO_SAID = { success: 'success', inactive: 'success', failure: 'failure', error: 'error' };
/** A commit's statuses, newest first, as GitHub gives them: the states of one build of Vercel's, each a minute after the other. */
const statuses = (states, begun, { context = 'Vercel', login = 'vercel[bot]' } = {}) => states
  .map((state, index) => ({ context, state, creator: { login }, created_at: new Date(Date.parse(begun) + index * 60_000).toISOString() })).reverse();
const landing = (sha, at, before) => ({ sha, commit: { committer: { date: at } }, parents: before === undefined ? [] : [{ sha: before }] });

/** A stand-in GitHub: `moments` are its deployments, newest first, at each look; the last one stays. `history` is one line of
 *  commits, oldest first; a commit that is not on it is on no line with them. `landed` are the commits of master, newest first,
 *  and `said` the statuses on a commit, by its id, where they are not simply what the list of deployments says. */
function gitHub(moments, fault = () => undefined, history = [A, B, C], { landed = [], said = {} } = {}) {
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
    if (path === 'commits') { assert.equal(searchParams.get('sha'), 'master'); return reply(landed); }
    const now = moments[Math.min(look, moments.length - 1)];
    const marked = /^commits\/([0-9a-f]{40})\/statuses$/u.exec(path)?.[1];
    if (marked !== undefined) {
      const own = said[marked]?.[Math.min(look, said[marked].length - 1)];
      const state = now.find((one) => one.sha === marked && one.creator.login === 'vercel[bot]')?.state;
      return reply(own ?? (state === null || state === undefined ? [] : statuses([ALSO_SAID[state] ?? 'pending'], '2026-12-25T10:00:00Z')));
    }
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
  assert.deepEqual(github.reads, ['deployments', 'deployments/3/statuses', `commits/${B}/statuses`, 'deployments/2/statuses', `commits/${A}/statuses`, 'commits']);
});

// The two landings of 26 December 2026 that GitHub's list of deployments never got, with what GitHub answers of them and of
// their neighbours. Both went live: the new words of the first were read on the site before anything else had landed.
const REAL = {
  before: { sha: '4b18577de'.padEnd(40, '0'), id: 6, landed: '2026-12-26T14:57:38Z', begun: '2026-12-26T14:57:42Z', done: '2026-12-26T14:59:06Z' },
  missing: { sha: '5e45c0ca835cb6b1f433d11442aaa1b1622f2bd0', landed: '2026-12-26T16:49:04Z', begun: '2026-12-26T16:49:08Z', done: '2026-12-26T16:50:34Z' },
  after: { sha: '27ddeaf8e'.padEnd(40, '0'), id: 7, landed: '2026-12-26T17:01:45Z', begun: '2026-12-26T17:01:49Z', done: '2026-12-26T17:03:19Z' },
  first: { sha: '8814490d87e109da2c2e7e539532bc927157fb69', landed: '2026-12-26T13:52:58Z', begun: '2026-12-26T13:53:02Z', done: '2026-12-26T14:25:26Z' },
};
const real = ({ sha, begun, done }, ended = true) => {
  const vercel = (state, at) => ({ context: 'Vercel', state, creator: { login: 'vercel[bot]' }, created_at: at });
  const railway = { context: 'bubbly-solace - @omnitwin/api', state: 'success', creator: { login: 'railway-app[bot]' }, created_at: '2026-12-26T23:59:59Z' };
  return [railway, ...(ended ? [vercel('success', done)] : []), vercel('pending', begun)];
};
const listed = ({ id, sha, done }, state) => ({ id, sha, creator: { login: 'vercel[bot]' }, created_at: done, state });
const line = (...ones) => ones.map((one, index) => landing(one.sha, one.landed, ones[index + 1]?.sha));

test('a landing that the list of deployments never got is known by Vercel\'s status on its commit', async () => {
  const { before, missing, after, first } = REAL, history = [first, before, missing, after].map(({ sha }) => sha);
  const said = { [missing.sha]: [real(missing)], [first.sha]: [real(first)] };
  const live = gitHub([[listed(before, 'success')]], undefined, history, { landed: line(missing, before, first), said });
  for (const [commit, verdict] of [[missing.sha, 'same'], [before.sha, 'later'], [null, 'same']]) {
    const answer = await servedWebBuild({ commit, waitMinutes: 0 }, live.with);
    assert.deepEqual([answer.verdict, answer.served], [verdict, { id: null, sha: missing.sha, state: 'success', at: missing.done }]);
  }
  // One that landed before the build that the list knows is not asked about.
  assert(!live.reads.includes(`commits/${first.sha}/statuses`));
  // The next landing takes its place, and it is still on the line before it.
  const next = gitHub([[listed(after, 'success'), listed(before, 'inactive')]], undefined, history, { landed: line(after, missing, before, first), said });
  assert.deepEqual([(await servedWebBuild({ commit: missing.sha, waitMinutes: 0 }, next.with)).verdict, (await servedWebBuild({ commit: null, waitMinutes: 0 }, next.with)).served.id], ['later', 7]);
  // Alone in the list's place, with no deployment at all.
  const alone = gitHub([[]], undefined, history, { landed: line(first), said });
  assert.equal((await servedWebBuild({ commit: first.sha, waitMinutes: 0 }, alone.with)).verdict, 'same');
});

test('while that status is pending the build is waited for, and the one before it is what is served', async () => {
  const { before, missing } = REAL, history = [before.sha, missing.sha];
  const with_ = (looks) => gitHub([[listed(before, 'success')], [listed(before, 'success')], [listed(before, 'success')]], undefined, history, { landed: line(missing, before), said: { [missing.sha]: looks } });
  assert.equal((await servedWebBuild({ commit: null, waitMinutes: 0 }, with_([real(missing, false)]).with)).served.sha, before.sha);
  const github = with_([real(missing, false), real(missing, false), real(missing)]);
  const answer = await servedWebBuild({ commit: missing.sha, waitMinutes: 10 }, github.with);
  assert.deepEqual([answer.verdict, answer.served.sha, github.clock.ms - 1_800_000_000_000], ['same', missing.sha, 30_000]);
});

test('where Vercel has told GitHub nothing of a landing, it is not said which build is served', async () => {
  const { before, missing } = REAL, landed = line(missing, before);
  const silent = () => gitHub([[listed(before, 'success')]], undefined, [before.sha, missing.sha], { landed, said: { [missing.sha]: [[]] } });
  for (const commit of [before.sha, missing.sha, null]) {
    const github = silent(), answer = await servedWebBuild({ commit, waitMinutes: 0 }, github.with);
    assert.deepEqual([answer.verdict, answer.doubt.sha, answer.served.sha], ['unclear', missing.sha, before.sha]);
    // It is looked at again for a minute, however short the wait that was asked for.
    assert.equal(github.clock.ms - 1_800_000_000_000, 60_000);
    assert.equal(inWords(answer), `- which web build is served cannot be told: Vercel has told GitHub nothing of \`${missing.sha}\`. The last one that both know of is \`${before.sha}\` (Vercel's deployment 6, made ${before.done})`);
  }
  // A landing of a moment ago has only not been spoken of yet.
  const fresh = silent(); fresh.clock.ms = Date.parse(missing.landed) + 3_000;
  assert.equal((await servedWebBuild({ commit: before.sha, waitMinutes: 0 }, fresh.with)).verdict, 'same');
});

test('where the list and the status do not agree on a build, it is not said which one is served', async () => {
  const older = { ...deployment(1, A), state: 'success' };
  for (const [state, last] of [['success', 'failure'], ['success', 'pending'], ['failure', 'success'], ['in_progress', 'success'], [null, 'success']]) {
    const github = gitHub([[{ ...deployment(2, B), state }, older]], undefined, undefined, { said: { [B]: [statuses([last], '2026-12-25T12:00:00Z')] } });
    const answer = await servedWebBuild({ commit: B, waitMinutes: 0 }, github.with);
    assert.deepEqual([answer.verdict, answer.doubt.id, answer.served.sha], ['unclear', 2, A], `${state} in the list, ${last} on the commit`);
    assert.match(inWords(answer), new RegExp(`cannot be told: of \`${B}\` GitHub's list of deployments and Vercel's status on the commit do not say the same`, 'u'));
  }
  // One of them that says it is over is enough where the other has not said how it ended: neither calls it live.
  const over = gitHub([[{ ...deployment(2, B), state: 'in_progress' }, older]], undefined, undefined, { said: { [B]: [statuses(['failure'], '2026-12-25T12:00:00Z')] } });
  assert.equal((await servedWebBuild({ commit: B, waitMinutes: 20 }, over.with)).verdict, 'other');
  // The two words come seconds apart, and then they agree.
  const late = gitHub([[{ ...deployment(2, B), state: 'in_progress' }, older], [{ ...deployment(2, B), state: 'success' }, older]], undefined, undefined, { said: { [B]: [statuses(['pending', 'success'], '2026-12-25T12:00:00Z')] } });
  assert.deepEqual([(await servedWebBuild({ commit: B, waitMinutes: 0 }, late.with)).verdict, late.clock.ms - 1_800_000_000_000], ['same', 15_000]);
});

test('a status is taken for Vercel\'s word only where it is, and for the build it is about', async () => {
  const { before, missing } = REAL;
  const of = async (own) => (await servedWebBuild({ commit: null, waitMinutes: 0 }, gitHub([[listed(before, 'success')]], undefined, undefined, { landed: line(missing, before), said: { [missing.sha]: [own] } }).with));
  assert.equal((await of(statuses(['success'], missing.begun, { login: 'somebody' }))).verdict, 'unclear');
  assert.equal((await of(statuses(['success'], missing.begun, { context: 'Vercel – another project' }))).verdict, 'unclear');
  // Built a second time, it counts from the second time.
  const again = [...statuses(['pending', 'success'], '2026-12-26T20:00:00Z'), ...statuses(['pending', 'failure'], missing.begun)];
  assert.equal((await of(again)).served.at, '2026-12-26T20:01:00.000Z');
  // An older commit that is put live again is the last one made, and a commit with two deployments has one status: its last one's.
  const back = gitHub([[{ ...listed(before, 'success'), id: 9, created_at: '2026-12-26T18:00:00Z' }, listed(before, 'inactive')]], undefined, undefined, { landed: line(missing, before), said: { [missing.sha]: [real(missing)] } });
  assert.equal((await servedWebBuild({ commit: null, waitMinutes: 0 }, back.with)).served.id, 9);
  const failedAgain = gitHub([[{ ...listed(before, 'failure'), id: 9, created_at: '2026-12-26T18:00:00Z' }, listed(before, 'success')]], undefined, undefined, { said: { [before.sha]: [statuses(['failure'], '2026-12-26T18:00:00Z')] } });
  assert.equal((await servedWebBuild({ commit: before.sha, waitMinutes: 0 }, failedAgain.with)).served.id, 6);
});

test('a build that took long is not passed over for one that landed after it began, nor the other way about', async () => {
  // The first of the two was half an hour in Vercel's hands, so the build before it can have gone live after it had landed.
  const { first } = REAL, before = { sha: '0d692ed0b'.padEnd(40, '0'), id: 5, landed: '2026-12-26T13:36:14Z', begun: '2026-12-26T13:36:18Z', done: '2026-12-26T14:10:00Z' };
  const look = (ended) => gitHub([[listed(before, 'success')]], undefined, [before.sha, first.sha], { landed: line(first, before), said: { [first.sha]: [real(first, ended)] } }).with;
  assert.deepEqual((({ verdict, served }) => [verdict, served.sha])(await servedWebBuild({ commit: first.sha, waitMinutes: 0 }, look(false))), ['wait', before.sha]);
  assert.equal((await servedWebBuild({ commit: null, waitMinutes: 0 }, look(true))).served.sha, first.sha);
  const failed = [{ ...real(first)[1], state: 'failure' }];
  assert.equal((await servedWebBuild({ commit: first.sha, waitMinutes: 20 }, gitHub([[listed(before, 'success')]], undefined, [before.sha, first.sha], { landed: line(first, before), said: { [first.sha]: [failed] } }).with)).verdict, 'other');
});

test('what a merge brought with it was never a release of its own', async () => {
  const { before, missing, after } = REAL;
  const merge = { ...landing(after.sha, after.landed, before.sha), parents: [{ sha: before.sha }, { sha: missing.sha }] };
  // The merge is still being built, so the look goes past it, to the release before it and not to what it brought.
  const github = gitHub([[listed(after, 'in_progress'), listed(before, 'success')]], undefined, undefined, { landed: [merge, landing(missing.sha, missing.landed, before.sha), landing(before.sha, before.landed)], said: { [missing.sha]: [[]] } });
  assert.deepEqual((({ verdict, served }) => [verdict, served.sha])(await servedWebBuild({ commit: null, waitMinutes: 0 }, github.with)), ['same', before.sha]);
  assert(!github.reads.includes(`commits/${missing.sha}/statuses`));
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
  const whole = [[{ ...deployment(1, A), state: 'success' }]];
  for (const [part, says] of [[/^commits$/u, /no list of commits/u], [/^commits\/.*\/statuses$/u, /no statuses of a commit/u]])
    await assert.rejects(servedWebBuild({ commit: A, waitMinutes: 0 }, gitHub(whole, (path) => (part.test(path) ? reply({}) : undefined)).with), says);
});

test('what is asked for is one build or the one that is served, and never half of either', () => {
  assert.deepEqual(asked(['--newest', '--output', 'one.json']), { commit: null, waitMinutes: 0, output: 'one.json' });
  assert.deepEqual(asked(['--commit', A, '--wait-minutes', '08', '--output', 'one.json']), { commit: A, waitMinutes: 8, output: 'one.json' });
  for (const argv of [[], ['--newest'], ['--newest', '--output'], ['--newest', '--output', 'one.json', '--commit', A], ['--commit', 'master', '--wait-minutes', '0', '--output', 'one.json'], ['--commit', A, '--output', 'one.json']])
    assert.throws(() => asked(argv), /expected --newest, or --commit/u, argv.join(' '));
});

test('the receipt says which build it was, and does not say it of a build that is not known', () => {
  const served = build(A, 'success', 7);
  // Whoever reads the receipt after a release was taken back by hand has to see what it cannot know.
  const byHand = 'That somebody has put an older build back by hand in Vercel does not show there';
  assert.equal(inWords({ verdict: 'same', served, commit: A }), `- the web build these pages are from, by what Vercel tells GitHub: \`${A}\` (Vercel's deployment 7, made 2026-12-25T10:00:00Z), the commit this receipt is for. ${byHand}`);
  for (const verdict of ['wait', 'other']) assert.equal(inWords({ verdict, served, commit: B }), `- the web serves another build, by what Vercel tells GitHub: \`${A}\` (Vercel's deployment 7, made 2026-12-25T10:00:00Z), not \`${B}\`, the commit this receipt is for. ${byHand}`);
  assert.equal(inWords({ verdict: 'later', served, commit: B }), `- the web serves a later release, by what Vercel tells GitHub: \`${A}\` (Vercel's deployment 7, made 2026-12-25T10:00:00Z), which holds \`${B}\`, the commit this receipt is for. ${byHand}`);
  for (const verdict of ['wait', 'none']) assert.match(inWords({ verdict, served: null, commit: B }), /^- the web build is not known: /u);
  assert.equal(inWords({ verdict: 'none', served: null, commit: null }), '- the web build is not known: no production build of the web is known to have succeeded');
  assert.equal(inWords({ verdict: 'same', served, commit: null }), `- the web build that is served, by what Vercel tells GitHub: \`${A}\` (Vercel's deployment 7, made 2026-12-25T10:00:00Z). ${byHand}`);
  // One that the list never got says where it is known from.
  assert.equal(inWords({ verdict: 'same', served: build(A, 'success', null), commit: A }), `- the web build these pages are from, by what Vercel tells GitHub: \`${A}\` (Vercel's status on the commit, of 2026-12-25T10:00:00Z; GitHub lists no deployment of it), the commit this receipt is for. ${byHand}`);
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

test('the commit a scheduled receipt is for and the build it then finds are chosen alike: by the same script', (t) => {
  const job = RECEIPT.jobs.get('choose'), step = job.step('Choose the commit this receipt reads');
  assert.deepEqual(job.steps.map(({ name }) => name), ["Checkout the receipt's own scripts", 'Setup Node.js', 'Choose the commit this receipt reads']);
  assert.deepEqual(job.step("Checkout the receipt's own scripts").with, { 'persist-credentials': 'false', 'sparse-checkout': '.github' });
  assert.equal(step.env.GH_TOKEN, '${{ github.token }}');
  if (!canRunSteps(t, 'jq')) return;
  const choose = (answer, says, status, env = {}) => runStep(step, { programs: { curl: 'exit 22',
    node: `[ "$*" = ".github/scripts/served-web-build.mjs --newest --output web-build.json" ] || exit 9\n${answer === null ? '' : `printf '%s' '${JSON.stringify(answer)}' > web-build.json\n`}echo '${says}'\nexit ${status}` },
    env: { ASKED: 'deployed', BRANCH_HEAD: B, REPOSITORY, API: 'https://api.example.com', GITHUB_REF_NAME: 'master', ...env } });
  const found = choose({ verdict: 'same', served: build(A, 'success') }, '- the web build that is served', 0);
  assert.deepEqual([found.status, found.outputs.sha], [0, A], found.stderr);
  assert.match(found.stdout, /- the web build that is served/u);
  // One that cannot be told is not taken for the last one that was known, and neither is a read that failed.
  for (const [answer, says] of [[{ verdict: 'unclear', served: build(A, 'success') }, '- cannot be told'], [{ verdict: 'none', served: null }, '- not known'], [null, '- could not be told']]) {
    const unknown = choose(answer, says, 1);
    assert.deepEqual([unknown.status, unknown.outputs.sha], [0, B], unknown.stderr);
    assert(unknown.stdout.includes(says));
    assert.match(unknown.stdout, /^::warning::Which web build is served is not known/mu);
  }
  assert.equal(choose(null, '', 9, { ASKED: C }).outputs.sha, C);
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
