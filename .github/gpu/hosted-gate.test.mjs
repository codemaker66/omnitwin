import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { POLICY, parseJson, sha256 } from './verify-receipt.mjs';
import { REPOSITORY, contextFromEnvironment, makeRequest, validateRequest, validateStatus,
  verifyEvidenceBundle, matchingStatus, waitForEvidence as evidenceWait, waitForRunStart as runStartWait,
  GitHubReader, prepareDirectory, gpuJobIsRunning, GPU_JOB_NAME, PREPARATION_WINDOW_MS, LONGEST_REQUEST_MS } from './hosted-gate.mjs';

// Every wait these tests start in this process is bounded twice, so that a wait that would never
// end fails its test instead of hanging the file: its GitHub refuses a read beyond a count, and
// its pause refuses beyond a count. The count of reads would not do it alone: a waiter that
// swallowed a failed read would swallow that refusal with it. A waiter that swallowed every
// failure of a poll would swallow both refusals, so a little past the bound the read and the
// pause stop answering at all: nothing can catch that, and the test ends as one whose promise
// never settled. A test that gives no pause of its own gets one that refuses at once, so no test
// here sleeps for real. A request lives 25 minutes and is polled every 20 s, and preparation
// makes 61 readings: far inside the bound.
const BOUND = 400, PAST_THE_BOUND = BOUND + 20;
const never = () => new Promise(() => {});

// A queued run is settled by its GPU job (T-972), so these waits also ask GitHub for the attempt's
// jobs. A test that says nothing of them gets a GPU job that has not started, which leaves a queued
// reading a held one; a test that does gives its GitHub a `jobs` of its own. The run's commit, which
// the job must share, is filled in where a test's run does not name one.
const RUN_HEAD = 'a'.repeat(40);
const JOBS_PATH = /^\/repos\/codemaker66\/omnitwin\/actions\/runs\/(\d+)\/attempts\/(\d+)\/jobs\?per_page=100&page=(\d+)$/u;
const gpuJob = (status = 'in_progress', change = {}) => ({ id: 5, name: GPU_JOB_NAME, run_id: 12345, run_attempt: 2, head_sha: RUN_HEAD,
  status, conclusion: status === 'completed' ? 'failure' : null, ...change });
const otherJob = (name, status) => gpuJob(status, { id: 6, name });
const NOT_STARTED = { jobs: () => ({ total_count: 1, jobs: [gpuJob('queued')] }) };
const bounded = (wait) => ({ api, sleep, ...rest }) => {
  let reads = 0, pauses = 0;
  return wait({ ...rest,
    api: { ...api, get: async (...asked) => {
      if (++reads > PAST_THE_BOUND) return never();
      assert.ok(reads <= BOUND, `The wait read GitHub more than ${BOUND} times`);
      const jobs = JOBS_PATH.exec(asked[0]);
      if (jobs !== null) return (api.jobs ?? NOT_STARTED.jobs)({ run: jobs[1], attempt: jobs[2], page: Number(jobs[3]) });
      const answer = await api.get(...asked);
      return /\/actions\/runs\/\d+$/u.test(asked[0]) ? { head_sha: RUN_HEAD, ...answer } : answer;
    } },
    sleep: async (ms) => {
      if (++pauses > PAST_THE_BOUND) return never();
      assert.ok(pauses <= BOUND, `The wait paused more than ${BOUND} times`);
      if (sleep === undefined) throw new Error('The wait paused, and its test gave it no pause');
      return sleep(ms);
    } });
};
const waitForEvidence = bounded(evidenceWait), waitForRunStart = bounded(runStartWait);

test('a wait that swallows every failure of a poll is stopped all the same: past the bound its GitHub stops answering', async () => {
  // A stand-in for a waiter that catches whatever a poll throws and polls again. It swallows the
  // bound's refusals with everything else, and it never lets a timer fire.
  let polls = 0; let ended = false;
  const swallowing = bounded(async ({ api, sleep }) => { for (;;) { polls++; try { await api.get('run'); await sleep(1); } catch { /* held back */ } } });
  swallowing({ api: { get: async () => ({}) }, sleep: async () => {} }).then(() => { ended = true; }, () => { ended = true; });
  for (let turn = 0; turn < 5; turn++) await new Promise((next) => { setImmediate(next); });
  // It read to the bound, was refused a few times more, and then waits on a read that never answers.
  assert.deepEqual({ polls, ended }, { polls: PAST_THE_BOUND + 1, ended: false });
});

// Synthetic authentication/source envelopes around unchanged retained samples.
// No test publishes a status, calls GitHub, or establishes real qualification.
const retained = readFileSync(new URL('./fixtures/retained-rtx4090-results.json', import.meta.url));
const encode = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
function fixture() {
  const results = parseJson(retained);
  const start = Date.parse(results.stats.startTime);
  const sourceHashes = Object.fromEntries(['package.json', 'pnpm-lock.yaml', 'packages/web/package.json',
    'packages/web/playwright.config.ts', 'packages/web/e2e/twin-performance.spec.ts',
    'packages/web/src/twin/__fixtures__/twin-fixture.ts', 'packages/web/src/twin/shell/twin-rooms.ts',
    'packages/web/src/twin/twin-copy.ts'].map((path) => [path, 'c'.repeat(64)]));
  sourceHashes['packages/web/e2e/twin-performance.spec.ts'] = POLICY.benchmarkSha256;
  const profile = { schemaVersion: 1, id: 'synthetic-unit-profile',
    renderer: 'ANGLE (Microsoft Corporation, D3D12 (NVIDIA GeForce RTX 4090), OpenGL 4.6)',
    runtime: { node: '22.23.2', playwright: '1.59.1', chromium: '147.0.7727.15',
      os: 'SYNTHETIC TEST OS', driver: 'SYNTHETIC TEST DRIVER' } };
  const source = { repository: REPOSITORY, commitSha: '1'.repeat(40), treeSha: '2'.repeat(40), sourceHashes };
  const prepared = makeRequest({ source, profile, profileBytes: encode(profile), verifierSha256: 'e'.repeat(64),
    repository: { full_name: REPOSITORY, private: false, id: 123, owner: { id: 456, login: 'codemaker66', type: 'User' } },
    context: { runId: '12345', runAttempt: '2', commitSha: source.commitSha }, nowMs: start - 2000,
    nonce: 'S'.repeat(32) });
  const receipt = { schemaVersion: 1, policyVersion: POLICY.version, source: structuredClone(source),
    runNonce: prepared.request.runNonce, renderer: profile.renderer, runtime: structuredClone(profile.runtime),
    quality: structuredClone(POLICY.quality), budgets: structuredClone(POLICY.budgets),
    run: { workers: 1, retries: 0, repeatEach: 1, exitCode: 0, exclusive: true,
      startedAt: new Date(start - 1000).toISOString(), endedAt: new Date(Math.ceil(start + results.stats.duration + 1000)).toISOString(),
      elapsedMs: results.stats.duration + 2000 },
    resultsSha256: sha256(retained) };
  const bundle = { schemaVersion: 1, requestSha256: sha256(prepared.requestBytes), receipt, resultsBase64: retained.toString('base64') };
  const value = { ...prepared, source, profile, bundle, nowMs: start + 60_000 };
  return repack(value);
}
function repack(f) {
  f.bundleBytes = encode(f.bundle);
  f.blobSha = createHash('sha1').update(`blob ${f.bundleBytes.length}\0`).update(f.bundleBytes).digest('hex');
  f.status = { id: 789, state: 'success', context: f.request.statusContext,
    creator: { ...f.request.operator, type: 'User' }, created_at: new Date(f.nowMs - 1000).toISOString(),
    description: `sha256:${sha256(f.bundleBytes)}`,
    target_url: `https://api.github.com/repos/${REPOSITORY}/git/blobs/${f.blobSha}` };
  return f;
}
// Preparation says in the job's log that it is waiting; the tests that do not ask what it says keep it quiet.
const QUIET = { note: () => {} };
// What preparation says once while it waits: its length is the window's, not a number of its own.
const WAITING_NOTE = `The CI run reads queued and this GPU job does not read in progress yet, so no GPU request is issued. Waiting up to ${PREPARATION_WINDOW_MS / 60_000} minutes for either.`;
function fakeApi(f, status = f.status) {
  let calls = 0;
  return { get: async (path) => {
    // No test asks this GitHub for anywhere near so much: a wait that never ends in the code under
    // test ends here instead of hanging the file.
    assert.ok(++calls <= 400, 'The waiter made more than 400 API calls');
    if (path.includes('/actions/runs/')) return { id: Number(f.request.runId), run_attempt: Number(f.request.runAttempt),
      repository: { id: f.request.repositoryId }, status: 'in_progress' };
    if (path.includes('/statuses?')) return status === null ? [] : [status];
    if (path.includes('/git/blobs/')) return f.bundleBytes;
    throw new Error('Unexpected API call');
  } };
}

test('request binds checkout, run attempt and exact independently generated trusted bytes', () => {
  const f = fixture();
  validateRequest({ ...f, expected: { source: f.source, runId: '12345', runAttempt: '2', operatorId: 456 } });
  assert.throws(() => validateRequest({ ...f, expected: { runAttempt: '1' } }), /runAttempt/u);
  assert.throws(() => validateRequest({ ...f, expected: { source: { ...f.source, commitSha: '3'.repeat(40) } } }), /Independent source/u);
});
test('a request may live as long as the one limit the waiter and the publisher share, and not a millisecond longer', () => {
  assert.equal(LONGEST_REQUEST_MS, 30 * 60_000);
  const f = fixture(); const issued = Date.parse(f.request.issuedAt);
  const living = (ms) => ({ request: { ...f.request, expiresAt: new Date(issued + ms).toISOString() }, trusted: f.trusted });
  validateRequest(living(LONGEST_REQUEST_MS));
  assert.throws(() => validateRequest(living(LONGEST_REQUEST_MS + 1)), /^Error: Invalid request lifetime$/u);
  // A request that expires as it is issued, or before, has no life at all.
  for (const ms of [0, -1, -60_000]) assert.throws(() => validateRequest(living(ms)), /^Error: Invalid request lifetime$/u, String(ms));
  // The request the job issues lives inside that limit.
  assert.ok(Date.parse(f.request.expiresAt) - issued < LONGEST_REQUEST_MS);
});
test('requires explicit repository/SHA/run/attempt from hosted environment', () => {
  const env = { GITHUB_REPOSITORY: REPOSITORY, GITHUB_SHA: '1'.repeat(40), GITHUB_RUN_ID: '2', GITHUB_RUN_ATTEMPT: '1' };
  assert.equal(contextFromEnvironment(env).runAttempt, '1');
  for (const field of Object.keys(env)) assert.throws(() => contextFromEnvironment({ ...env, [field]: '' }));
});
test('authenticated synthetic envelope verifies all five raw cases and preserves exact report bytes', () => {
  const f = fixture(); const result = verifyEvidenceBundle(f);
  assert.equal(result.verification.casesPassedOnce, 5);
  assert.ok(result.resultsBytes.equals(retained));
});
test('historical evidence re-verifies after expiry but cannot be newly accepted', () => {
  const f = fixture(); f.nowMs = Date.parse(f.request.expiresAt) + 60_000;
  assert.equal(verifyEvidenceBundle(f).verification.casesPassedOnce, 5);
  assert.throws(() => verifyEvidenceBundle({ ...f, allowExpired: false }), /expired/u);
});
for (const [name, change, pattern] of [
  ['wrong operator', f => { f.status.creator.id++; }, /creator/u],
  ['bot reusing login', f => { f.status.creator.type = 'Bot'; }, /creator/u],
  ['another attempt', f => { f.status.context = f.status.context.replace('/2/', '/1/'); }, /context/u],
  ['stale status', f => { f.status.created_at = '2020-01-01T00:00:00Z'; }, /Stale/u],
  ['future status', f => { f.status.created_at = new Date(f.nowMs + 1000).toISOString(); }, /future/u],
  ['worker failure', f => { f.status.state = 'failure'; }, /failure/u],
  ['missing hash', f => { f.status.description = '5 passed'; }, /digest/u],
  ['changed bytes', f => { f.bundleBytes = Buffer.concat([f.bundleBytes, Buffer.from(' ')]); }, /digest/u],
  ['arbitrary URL', f => { f.status.target_url = 'https://example.com/receipt'; }, /URL/u],
  ['same host other repo', f => { f.status.target_url = f.status.target_url.replace('/omnitwin/', '/evil/'); }, /URL/u],
  ['URL query', f => { f.status.target_url += '?redirect=evil'; }, /URL/u],
]) test(`rejects ${name}`, () => { const f = fixture(); change(f); assert.throws(() => verifyEvidenceBundle(f), pattern); });
test('rejects a rehashed bundle bound to another request', () => {
  const f = fixture(); f.bundle.requestSha256 = 'f'.repeat(64); repack(f);
  assert.throws(() => verifyEvidenceBundle(f), /request binding/u);
});
test('rejects raw report omissions even with authentic status and matching digest', () => {
  const f = fixture(); const report = parseJson(retained); report.suites[0].specs.pop();
  const bytes = encode(report); f.bundle.resultsBase64 = bytes.toString('base64');
  f.bundle.receipt.resultsSha256 = sha256(bytes); repack(f);
  assert.throws(() => verifyEvidenceBundle(f), /exactly five/u);
});
test('rejects an execution predating its fresh challenge', () => {
  const f = fixture(); f.bundle.receipt.run.startedAt = new Date(Date.parse(f.request.issuedAt) - 1).toISOString(); repack(f);
  assert.throws(() => verifyEvidenceBundle(f), /request lifetime/u);
});
test('paginates statuses and does not fall back from a later failure', async () => {
  const f = fixture(); let calls = 0;
  const status = await matchingStatus({ get: async () => ++calls === 1
    ? Array.from({ length: 100 }, () => ({ context: 'other' })) : [{ ...f.status, state: 'failure' }, f.status] }, f.request);
  assert.equal(calls, 2); assert.equal(status.state, 'failure');
  assert.throws(() => validateStatus(status, f.request, f.nowMs), /failure/u);
});
test('fully missing evidence expires without success or arbitrary repeated execution', async () => {
  const f = fixture(); let now = Date.parse(f.request.expiresAt) - 1;
  await assert.rejects(waitForEvidence({ ...f, api: fakeApi(f, null), now: () => now, sleep: async () => { now += 2; } }), /not received/u);
});
test('changed or cancelled hosted attempt rejects before receipt download', async () => {
  const f = fixture();
  await assert.rejects(waitForEvidence({ ...f, api: { get: async () => ({ id: 12345, run_attempt: 3,
    repository: { id: 123 }, status: 'in_progress' }) }, now: () => f.nowMs }), /active assigned attempt/u);
});

test('preparation waits for the same queued attempt to actually become in_progress', async () => {
  const f = fixture(); let calls = 0; let now = 0; const sleeps = [];
  await waitForRunStart({ ...QUIET, assignment: f.request, now: () => now,
    api: { get: async (path) => {
      assert.equal(path, `/repos/${REPOSITORY}/actions/runs/${f.request.runId}`);
      return { id: 12345, run_attempt: 2, repository: { id: 123 }, status: ++calls < 3 ? 'queued' : 'in_progress' };
    } }, sleep: async (ms) => { sleeps.push(ms); now += ms; } });
  assert.equal(calls, 3); assert.deepEqual(sleeps, [5_000, 5_000]);
});

test('preparation proceeds immediately for an already active assigned attempt', async () => {
  const f = fixture(); let sleeps = 0;
  await waitForRunStart({ ...QUIET, assignment: f.request, api: fakeApi(f), sleep: async () => { sleeps++; } });
  assert.equal(sleeps, 0);
});

for (const status of ['completed', 'cancelled', 'waiting', 'pending', 'requested', undefined]) {
  test(`preparation does not retry non-queued status ${status}`, async () => {
    const f = fixture(); let calls = 0; let sleeps = 0;
    await assert.rejects(waitForRunStart({ ...QUIET, assignment: f.request, api: { get: async () => {
      calls++; return { id: 12345, run_attempt: 2, repository: { id: 123 }, status };
    } }, sleep: async () => { sleeps++; } }), /active assigned attempt/u);
    assert.equal(calls, 1); assert.equal(sleeps, 0);
  });
}

for (const change of [{ id: 999 }, { run_attempt: 3 }, { repository: { id: 999 } }]) {
  test(`preparation rejects changed identity after a queued observation: ${JSON.stringify(change)}`, async () => {
    const f = fixture(); let calls = 0; let sleeps = 0;
    await assert.rejects(waitForRunStart({ ...QUIET, assignment: f.request, api: { get: async () => ({
      id: 12345, run_attempt: 2, repository: { id: 123 }, status: 'queued', ...(++calls > 1 ? change : {}),
    }) }, sleep: async () => { sleeps++; } }), /active assigned attempt/u);
    assert.equal(calls, 2); assert.equal(sleeps, 1);
  });
}

test('preparation rejects a terminal transition and API failure without retrying them', async () => {
  const f = fixture();
  for (const failure of ['completed', new Error('GitHub read failed (403)')]) {
    let calls = 0; let sleeps = 0;
    await assert.rejects(waitForRunStart({ ...QUIET, assignment: f.request, api: { get: async () => {
      calls++;
      if (calls > 1 && failure instanceof Error) throw failure;
      return { id: 12345, run_attempt: 2, repository: { id: 123 }, status: calls === 1 ? 'queued' : failure };
    } }, sleep: async () => { sleeps++; } }), /active assigned attempt|GitHub read failed/u);
    assert.equal(calls, 2); assert.equal(sleeps, 1);
  }
});

test('preparation bounds persistent queued state by elapsed time and by poll count', async () => {
  const f = fixture();
  for (const advanceClock of [true, false]) {
    let now = 0; let calls = 0; const sleeps = [];
    await assert.rejects(waitForRunStart({ ...QUIET, assignment: f.request, now: () => now,
      api: { get: async () => { calls++; return { id: 12345, run_attempt: 2, repository: { id: 123 }, status: 'queued' }; } },
      sleep: async (ms) => { sleeps.push(ms); if (advanceClock) now += ms; } }), /preparation window/u);
    // One reading every five seconds for the whole window, and one more at its end.
    const polls = PREPARATION_WINDOW_MS / 5_000;
    assert.equal(calls, polls + 1); assert.equal(sleeps.length, polls);
    assert.equal(sleeps.reduce((sum, ms) => sum + ms, 0), PREPARATION_WINDOW_MS);
  }
  // A clock that runs ahead of the pauses reaches the end of the window with readings to spare:
  // preparation stops there, without another reading.
  let now = 0; let calls = 0; const sleeps = [];
  await assert.rejects(waitForRunStart({ ...QUIET, assignment: f.request, now: () => now,
    api: { get: async () => { calls++; return { id: 12345, run_attempt: 2, repository: { id: 123 }, status: 'queued' }; } },
    sleep: async (ms) => { sleeps.push(ms); now += 2 * ms; } }), /preparation window/u);
  assert.equal(calls, PREPARATION_WINDOW_MS / 10_000 + 1); assert.equal(sleeps.length, PREPARATION_WINDOW_MS / 10_000);
});

test('preparation fails closed on a clock that answers no number (NaN), without reading on', async () => {
  // The real clock cannot answer so. A wait that compared the other way round would read on and
  // return on the next in_progress reading, and a request would be issued outside any window.
  const f = fixture(); const times = [0, 0, Number.NaN]; let calls = 0; let sleeps = 0;
  await assert.rejects(waitForRunStart({ ...QUIET, assignment: f.request, now: () => (times.length > 0 ? times.shift() : 0),
    api: { get: async () => ({ id: 12345, run_attempt: 2, repository: { id: 123 }, status: ++calls < 2 ? 'queued' : 'in_progress' }) },
    sleep: async () => { sleeps++; } }), /preparation window/u);
  assert.equal(calls, 1); assert.equal(sleeps, 0);
});

// GitHub reports the whole run as queued while a job that has been created waits for a runner.
// In run 49126655113, attempt 1, a browser shard waited 82 seconds with two runs in flight, and
// preparation, which then waited one minute, gave up two seconds before the shard started. Here the
// GPU job is not listed as started either, so the window is what is tested.
test('preparation waits out a job that takes over a minute to get a runner', async () => {
  const f = fixture(); let now = 0; let calls = 0; const sleeps = []; const notes = [];
  await waitForRunStart({ ...QUIET, assignment: f.request, now: () => now, note: (line) => { notes.push(line); },
    api: { get: async () => { calls++; return { id: 12345, run_attempt: 2, repository: { id: 123 }, status: now < 82_000 ? 'queued' : 'in_progress' }; } },
    sleep: async (ms) => { sleeps.push(ms); now += ms; } });
  assert.equal(calls, 18); assert.equal(sleeps.length, 17); assert.ok(sleeps.every((ms) => ms === 5_000));
  // The job's log says once why no request has been issued yet.
  assert.deepEqual(notes, [WAITING_NOTE]);
});

test('preparation says nothing for a run that is already in progress, and a note that cannot be written does not end it', async () => {
  const f = fixture(); const notes = [];
  await waitForRunStart({ ...QUIET, assignment: f.request, api: fakeApi(f), note: (line) => { notes.push(line); }, sleep: async () => {} });
  assert.deepEqual(notes, []);
  let calls = 0;
  await waitForRunStart({ ...QUIET, assignment: f.request, note: () => { throw new Error('write EPIPE'); }, sleep: async () => {},
    api: { get: async () => ({ id: 12345, run_attempt: 2, repository: { id: 123 }, status: ++calls < 2 ? 'queued' : 'in_progress' }) } });
  assert.equal(calls, 2);
});

test('with no note given, preparation says that it is waiting in one line on the job\'s standard output', () => {
  const script = `import { waitForRunStart } from ${JSON.stringify(new URL('./hosted-gate.mjs', import.meta.url).href)};
    const assignment = { runId: '7', runAttempt: '1', repositoryId: 3 };
    const api = { get: async (path) => (path.includes('/jobs?') ? { jobs: [] } : { id: 7, run_attempt: 1, repository: { id: 3 }, status: 'queued' }) };
    await waitForRunStart({ api, assignment, now: () => 0, sleep: async () => { throw new Error('stop after the note'); } })
      .catch((error) => { process.stderr.write(error.message); });`;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30_000 });
  assert.deepEqual({ status: run.status, stdout: run.stdout, stderr: run.stderr },
    { status: 0, stdout: `${WAITING_NOTE}\n`, stderr: 'stop after the note' });
});

// The case that failed master's run 50734643807 and three pull requests on 21 December 2026: runners
// were short, so the run read queued long past the window while the GPU job itself was running.
test('preparation issues its request at once in a run that never stops reading queued, while its own GPU job is in progress', async () => {
  const f = fixture(); const notes = []; let sleeps = 0; let runs = 0; const asked = [];
  await waitForRunStart({ assignment: f.request, note: (line) => { notes.push(line); }, sleep: async () => { sleeps++; },
    api: { get: async () => { runs++; return { id: 12345, run_attempt: 2, repository: { id: 123 }, status: 'queued' }; },
      jobs: (page) => { asked.push(page); return { total_count: 3, jobs: [otherJob('E2E CPU (7/8)', 'queued'), gpuJob('in_progress'), otherJob('Browser gate tooling', 'completed')] }; } } });
  assert.deepEqual({ runs, sleeps, notes, asked }, { runs: 1, sleeps: 0, notes: [], asked: [{ run: '12345', attempt: '2', page: 1 }] });
});

test('preparation waits for its GPU job to be listed as started, and no longer, while the run goes on reading queued', async () => {
  const f = fixture(); const listed = [undefined, 'queued', 'waiting', 'in_progress']; let now = 0; let asks = 0; const sleeps = [];
  await waitForRunStart({ ...QUIET, assignment: f.request, now: () => now, sleep: async (ms) => { sleeps.push(ms); now += ms; },
    api: { get: async () => ({ id: 12345, run_attempt: 2, repository: { id: 123 }, status: 'queued' }),
      jobs: () => { const status = listed[asks++]; return { jobs: status === undefined ? [] : [gpuJob(status)] }; } } });
  assert.deepEqual({ asks, sleeps }, { asks: 4, sleeps: [5_000, 5_000, 5_000] });
});

test('a GPU job that reads in progress only after the window has closed issues nothing', async () => {
  const f = fixture(); let now = 0;
  await assert.rejects(waitForRunStart({ ...QUIET, assignment: f.request, now: () => now, sleep: async () => {},
    api: { get: async () => ({ id: 12345, run_attempt: 2, repository: { id: 123 }, status: 'queued' }),
      jobs: () => { now = PREPARATION_WINDOW_MS + 1; return { jobs: [gpuJob('in_progress')] }; } } }), /preparation window/u);
});

// What a queued run's GPU job may say, asked directly: true lets the attempt count as running,
// false makes the caller wait, and everything else is refused.
const QUEUED_RUN = { id: 12345, run_attempt: 2, head_sha: RUN_HEAD, status: 'queued' };
const askJobs = (jobs, run = QUEUED_RUN) => gpuJobIsRunning({ get: async (path) => { const page = Number(JOBS_PATH.exec(path)[3]); return typeof jobs === 'function' ? jobs(page) : { jobs }; } }, run);
test('only a GPU job in progress on the assigned attempt makes a queued run count as running', async () => {
  assert.equal(await askJobs([gpuJob('in_progress')]), true);
  for (const jobs of [[], [otherJob('E2E built site', 'in_progress')], ...['queued', 'waiting', 'pending', 'requested'].map((status) => [gpuJob(status)])])
    assert.equal(await askJobs(jobs), false, JSON.stringify(jobs));
});
for (const [name, jobs, pattern, run] of [
  ['an ended job that failed', [gpuJob('completed')], /no longer active/u],
  ['an ended job that passed', [gpuJob('completed', { conclusion: 'success' })], /no longer active/u],
  ['a skipped job', [gpuJob('completed', { conclusion: 'skipped' })], /no longer active/u],
  ['a job in progress that carries a conclusion', [gpuJob('in_progress', { conclusion: 'cancelled' })], /no longer active/u],
  ['a waiting job that carries a conclusion', [gpuJob('queued', { conclusion: 'cancelled' })], /no longer active/u],
  ['a status GitHub does not document', [gpuJob('IN_PROGRESS')], /no longer active/u],
  ['a job with no status', [gpuJob(undefined, { status: undefined })], /no longer active/u],
  ['a job with no conclusion field', [gpuJob('in_progress', { conclusion: undefined })], /no longer active/u],
  ['another attempt\'s job', [gpuJob('in_progress', { run_attempt: 1 })], /differs from the assigned attempt/u],
  ['another run\'s job', [gpuJob('in_progress', { run_id: 999 })], /differs from the assigned attempt/u],
  ['a job on another commit', [gpuJob('in_progress', { head_sha: 'b'.repeat(40) })], /differs from the assigned attempt/u],
  ['a run that names no commit', [gpuJob('in_progress', { head_sha: undefined })], /differs from the assigned attempt/u, { ...QUEUED_RUN, head_sha: undefined }],
  ['two GPU jobs', [gpuJob('in_progress'), gpuJob('queued', { id: 9 })], /more than one GPU job/u],
  ['an answer that is no job page', () => ({ jobs: null }), /Invalid job page/u],
  ['a page longer than was asked for', () => ({ jobs: Array(101).fill(gpuJob('queued')) }), /Invalid job page/u],
]) test(`a queued run is refused on ${name}`, () => assert.rejects(askJobs(jobs, run), pattern));

// GitHub's own answers from the day runners were short: two runs that read queued, one whose GPU
// job was running and one whose GPU job had that moment given up on the reading.
test("GitHub's own answers from a real shortage: the running GPU job goes on, and the ended one is refused", async () => {
  const seen = parseJson(readFileSync(new URL('./fixtures/queued-runs-2026-12-21.json', import.meta.url)));
  for (const [state, waiting] of [['running', true], ['ended', true]]) {
    assert.equal(seen[state].run.status, 'queued');
    assert.equal(seen[state].jobs.jobs.some((job) => job.status === 'queued'), waiting);
    assert.equal(seen[state].jobs.jobs.length, seen[state].jobs.total_count);
  }
  const prepare = ({ run, jobs }) => waitForRunStart({ api: { get: async () => run, jobs: ({ run: id, attempt }) => {
    assert.deepEqual([id, attempt], [String(run.id), String(run.run_attempt)]); return jobs; } }, note: () => { throw new Error('nothing is waited for'); },
  assignment: { runId: String(run.id), runAttempt: String(run.run_attempt), repositoryId: run.repository.id } });
  await prepare(seen.running);
  await assert.rejects(prepare(seen.ended), /The GPU job of the assigned attempt is no longer active/u);
});

test('the GPU job is found on a later page, a second one there is still refused, and the pages have an end', async () => {
  const full = Array(100).fill(otherJob('E2E CPU (1/8)', 'queued'));
  assert.equal(await askJobs((page) => ({ jobs: page === 1 ? full : [gpuJob('in_progress')] })), true);
  await assert.rejects(askJobs((page) => ({ jobs: page === 1 ? [gpuJob('in_progress'), ...full.slice(1)] : [gpuJob('in_progress')] })), /more than one GPU job/u);
  await assert.rejects(askJobs(() => ({ jobs: full })), /pagination limit/u);
});

test('the GPU job is asked for by the name ci.yml gives it, in the one job that runs this gate', () => {
  const workflow = readFileSync(new URL('../workflows/ci.yml', import.meta.url), 'utf8').split('\r\n').join('\n');
  const job = /\n  gpu-required:\n([\s\S]*?)\n  [a-z][a-z-]*:\n/u.exec(workflow)[1];
  assert.equal(/^    name: (.+)$/mu.exec(job)[1], GPU_JOB_NAME);
  assert.equal(workflow.split('hosted-gate.mjs prepare').length - 1, 1); assert.ok(job.includes('hosted-gate.mjs prepare'));
  assert.equal(workflow.split(`name: ${GPU_JOB_NAME}`).length - 1, 1);
});

test('the window is five minutes, and the GPU job\'s time limit leaves room for it and for the request\'s whole life', () => {
  assert.equal(PREPARATION_WINDOW_MS, 5 * 60_000);
  const workflow = readFileSync(new URL('../workflows/ci.yml', import.meta.url), 'utf8').split('\r\n').join('\n');
  const job = /\n  gpu-required:\n([\s\S]*?)\n  [a-z][a-z-]*:\n/u.exec(workflow)[1];
  const jobLimit = Number(/^    timeout-minutes: (\d+)$/mu.exec(job)[1]);
  const waitLimit = Number(/name: Require authenticated GPU evidence before expiry\n        timeout-minutes: (\d+)$/mu.exec(job)[1]);
  const f = fixture(); const requestLife = (Date.parse(f.request.expiresAt) - Date.parse(f.request.issuedAt)) / 60_000;
  // The wait step outlasts the request by two minutes. A poll that begins at the request's
  // expiry, or just before it, still reads the run and then each page of statuses, each read of
  // up to twenty seconds, before the expiry refuses it: about forty seconds past expiry where
  // the statuses fit one page. A step that ended with the request can be cut off in the middle
  // of that poll, with no line from the waiter. Two minutes is that with room to spare.
  // The job outlasts the window, the wait step and two minutes for the checkout, the uploads and
  // the verification, which took 111 seconds at most over 42 measured jobs. The waiter stops
  // within about a minute of the request's expiry, before the step's limit, so more than that
  // is left in practice.
  assert.deepEqual({ requestLife, roomForTheLastPoll: waitLimit >= requestLife + 2, roomInTheJob: PREPARATION_WINDOW_MS / 60_000 + waitLimit + 2 <= jobLimit },
    { requestLife: 25, roomForTheLastPoll: true, roomInTheJob: true });
});

test('preparation cannot accept an active response returned after its bounded window', async () => {
  const f = fixture(); let now = 0; let sleeps = 0;
  await assert.rejects(waitForRunStart({ ...QUIET, assignment: f.request, now: () => now,
    api: { get: async () => { now = PREPARATION_WINDOW_MS + 1; return { id: 12345, run_attempt: 2, repository: { id: 123 }, status: 'in_progress' }; } },
    sleep: async () => { sleeps++; } }), /preparation window/u);
  assert.equal(sleeps, 0);
});

// A GitHub whose run reads follow the given list, one entry per read: the last entry repeats,
// or with `cycle` the whole list does.
// An entry is a status, the fields of a reading that differ from the assigned attempt's, or an
// error for a read that fails. The statuses under the request's context follow `statuses` in the
// same way, one entry per lookup, the last repeating, and so do the bytes served for a receipt
// (`receipts`). `asked` records, in order, what the waiter asked for.
function scriptedApi(f, readings, { status = f.status, statuses = [status], receipts = [f.bundleBytes], onRead = () => {}, cycle = false } = {}) {
  const asked = []; let reads = 0; let lookups = 0; let fetches = 0;
  return { asked, get: async (path) => {
    // A request lives 25 minutes, and a poll is at most four calls every 20 s: under 400 calls.
    // A wait that never pauses in the code under test ends here instead of spinning.
    assert.ok(asked.length < 400, 'The waiter made more than 400 API calls');
    if (path === `/repos/${REPOSITORY}/actions/runs/${f.request.runId}`) {
      const entry = readings[cycle ? reads % readings.length : Math.min(reads, readings.length - 1)]; reads++; asked.push('run'); onRead(reads);
      if (entry instanceof Error) throw entry;
      return { id: 12345, run_attempt: 2, repository: { id: 123 }, ...(typeof entry === 'object' ? entry : { status: entry }) };
    }
    if (path.includes('/statuses?')) { asked.push('statuses'); const served = statuses[Math.min(lookups++, statuses.length - 1)]; return served === null ? [] : [served]; }
    if (path.includes('/git/blobs/')) { asked.push('receipt'); return receipts[Math.min(fetches++, receipts.length - 1)]; }
    throw new Error('Unexpected API call');
  } };
}
// Runs the evidence wait against that GitHub on a clock that only a wait moves, so a wait that
// pauses without end in the code under test ends here, at the request's expiry, as a refusal.
// The outcome is kept small on purpose: an accepted result holds the whole evidence bundle,
// and a failed comparison of it would have the assertion printer write all of it out.
// `jobs(asked, clock)` gives the GPU job's status each time a queued reading has it asked for; without
// it the job has not started, so a queued reading holds its poll.
async function scriptedWait(f, readings, options = {}) {
  const sleeps = []; const notes = []; const clock = { now: f.nowMs };
  const api = scriptedApi(f, readings, { ...options, onRead: (reads) => options.onRead?.(reads, clock) });
  let jobAsks = 0;
  if (options.jobs !== undefined) api.jobs = () => { api.asked.push('jobs'); return { jobs: [gpuJob(options.jobs(++jobAsks, clock))] }; };
  const outcome = await waitForEvidence({ ...f, api, now: () => clock.now, sleep: async (ms) => { sleeps.push(ms); clock.now += ms; },
    note: options.note ?? ((line) => { notes.push(line); }) })
    .then((result) => ({ accepted: { casesPassedOnce: result.verification.casesPassedOnce, exactBundle: result.bundleBytes.equals(f.bundleBytes) } }),
      (error) => ({ refusal: String(error) }));
  return { outcome, asked: api.asked, sleeps, notes, endedAt: clock.now };
}
const ONE_POLL = ['run', 'statuses', 'receipt', 'run'];
const ACCEPTED = { accepted: { casesPassedOnce: 5, exactBundle: true } };
const INACTIVE = 'Error: CI run is no longer the active assigned attempt';
const HELD_NOTE = 'The CI run read queued and its GPU job did not read in progress, so this poll is held back and nothing is accepted on it. Polling goes on until either does or the request expires.';
const STILL_QUEUED = 'Error: The CI run read queued, and its GPU job not in progress, on the last poll before expiry; GPU evidence was not accepted';

const QUEUED_POLL = ['run', 'jobs', 'statuses', 'receipt', 'run', 'jobs'];
test('evidence is accepted in a run that reads queued at every reading, while its GPU job is in progress', async () => {
  const { outcome, asked, sleeps, notes } = await scriptedWait(fixture(), ['queued'], { jobs: () => 'in_progress' });
  assert.deepEqual(outcome, ACCEPTED);
  assert.deepEqual({ asked, sleeps, notes }, { asked: QUEUED_POLL, sleeps: [], notes: [] });
});

test('evidence that arrives far into a request is accepted though the run has read queued all along', async () => {
  // Thirty polls, ten minutes, of a queued run with nothing published; then the operator's status.
  const f = fixture(); f.nowMs = Date.parse(f.request.issuedAt) + 60_000;
  const { outcome, asked, sleeps, notes } = await scriptedWait(f, ['queued'], { jobs: () => 'in_progress', statuses: [...Array(30).fill(null), f.status] });
  assert.deepEqual(outcome, ACCEPTED);
  assert.deepEqual({ sleeps: sleeps.length, last: asked.slice(-6), notes }, { sleeps: 30, last: QUEUED_POLL, notes: [] });
});

test('evidence verified while the GPU job was running is refused when that job has ended by the second reading', async () => {
  const { outcome, asked } = await scriptedWait(fixture(), ['queued'], { jobs: (ask) => (ask === 1 ? 'in_progress' : 'completed') });
  assert.deepEqual(outcome, { refusal: 'Error: The GPU job of the assigned attempt is no longer active' });
  assert.deepEqual(asked, QUEUED_POLL);
});

test('evidence verified before the GPU job stops reading in progress is not accepted on that: the whole poll is made again', async () => {
  const { outcome, asked, sleeps, notes } = await scriptedWait(fixture(), ['queued'], { jobs: (ask) => (ask === 2 ? 'queued' : 'in_progress') });
  assert.deepEqual(outcome, ACCEPTED);
  assert.deepEqual({ asked, sleeps, notes }, { asked: [...QUEUED_POLL, ...QUEUED_POLL], sleeps: [20_000], notes: [HELD_NOTE] });
});

test('evidence wait holds a poll back on a queued reading, asking for no status or receipt on it', async () => {
  const { outcome, asked, sleeps } = await scriptedWait(fixture(), ['queued', 'queued', 'in_progress']);
  assert.deepEqual(outcome, ACCEPTED);
  assert.deepEqual(asked, ['run', 'run', ...ONE_POLL]);
  assert.deepEqual(sleeps, [20_000, 20_000]);
});

test('a poll after a held-back one verifies afresh what it fetches: a status that has changed is not accepted on the earlier verification', async () => {
  // Between the two polls the status under the context changes to one whose digest is not the
  // bundle's. A waiter that fetched again and kept the first poll's verification would accept it.
  const f = fixture(); const changed = { ...f.status, description: `sha256:${'0'.repeat(64)}` };
  const { outcome, asked } = await scriptedWait(f, ['in_progress', 'queued', 'in_progress', 'in_progress'], { statuses: [f.status, changed] });
  assert.deepEqual(outcome, { refusal: 'Error: Evidence bundle digest mismatch' });
  assert.deepEqual(asked, ['run', 'statuses', 'receipt', 'run', 'run', 'statuses', 'receipt']);
});

test('a poll after a held-back one verifies afresh also when the status keeps its digest and names other bytes', async () => {
  // Between the two polls the status comes to name another blob under the same digest, and that
  // blob's bytes are served. A waiter that kept its verification for as long as the digest
  // stayed the same would return bytes it never verified.
  const f = fixture(); const other = Buffer.from('{"not":"the bundle that was verified"}');
  const otherSha = createHash('sha1').update(`blob ${other.length}\0`).update(other).digest('hex');
  const moved = { ...f.status, target_url: `https://api.github.com/repos/${REPOSITORY}/git/blobs/${otherSha}` };
  const { outcome, asked } = await scriptedWait(f, ['in_progress', 'queued', 'in_progress', 'in_progress'], { statuses: [f.status, moved], receipts: [f.bundleBytes, other] });
  assert.deepEqual(outcome, { refusal: 'Error: Evidence bundle digest mismatch' });
  assert.deepEqual(asked, ['run', 'statuses', 'receipt', 'run', 'run', 'statuses', 'receipt']);
});

test('evidence verified before a queued reading is not accepted on it: the whole poll is made again', async () => {
  const { outcome, asked, sleeps } = await scriptedWait(fixture(), ['in_progress', 'queued', 'in_progress', 'in_progress']);
  assert.deepEqual(outcome, ACCEPTED);
  assert.deepEqual(asked, [...ONE_POLL, ...ONE_POLL]);
  assert.deepEqual(sleeps, [20_000]);
});

test('a run that reads queued on the last poll before expiry is refused, whether or not its evidence had arrived', async () => {
  for (const [readings, firstPoll] of [[['queued'], ['run']], [['in_progress', 'queued'], ONE_POLL]]) {
    const f = fixture();
    const { outcome, asked, sleeps, endedAt } = await scriptedWait(f, readings);
    assert.deepEqual(outcome, { refusal: STILL_QUEUED });
    assert.equal(endedAt, Date.parse(f.request.expiresAt) + 1);
    assert.deepEqual(asked.slice(0, firstPoll.length), firstPoll);
    assert.ok(asked.length > firstPoll.length && asked.slice(firstPoll.length).every((call) => call === 'run'));
    assert.ok(sleeps.length > 2 && sleeps.slice(0, -2).every((ms) => ms === 20_000));
  }
});

test('evidence verified on every poll but always followed by a queued reading is refused as queued, not as missing', async () => {
  const { outcome, asked } = await scriptedWait(fixture(), ['in_progress', 'queued'], { cycle: true });
  assert.deepEqual(outcome, { refusal: STILL_QUEUED });
  assert.equal(asked.length % 4, 0);
  for (let poll = 0; poll < asked.length; poll += 4) assert.deepEqual(asked.slice(poll, poll + 4), ONE_POLL);
});

test('missing evidence is still reported as missing after a queued reading has passed', async () => {
  const { outcome, asked } = await scriptedWait(fixture(), ['queued', 'in_progress'], { status: null });
  assert.deepEqual(outcome, { refusal: 'Error: GPU evidence was not received before expiry' });
  assert.deepEqual(asked.slice(0, 4), ['run', 'run', 'statuses', 'run']);
  assert.ok(!asked.includes('receipt'));
});

for (const status of ['completed', 'cancelled', 'waiting', 'pending', 'requested', undefined]) {
  test(`evidence wait holds nothing back for non-queued status ${status}, and names the status it read`, async () => {
    for (const [readings, expected, waits] of [
      [[status], ['run'], 0],
      [['in_progress', status], ONE_POLL, 0],
      [['queued', status], ['run', 'run'], 1],
    ]) {
      const { outcome, asked, sleeps } = await scriptedWait(fixture(), readings);
      assert.deepEqual(outcome, { refusal: `${INACTIVE} (status read: ${status ?? 'unreadable'})` });
      assert.deepEqual(asked, expected); assert.equal(sleeps.length, waits);
    }
  });
}

test('a status that is not lower-case letters and underscores, at most 32, is not repeated in the job log', async () => {
  for (const status of ['IN_PROGRESS', 'QUEUED', 'in progress', 'queued\n::error::forged', 'x'.repeat(33), '', 7, null, {}]) {
    const { outcome, asked, sleeps } = await scriptedWait(fixture(), [{ status }]);
    assert.deepEqual(outcome, { refusal: `${INACTIVE} (status read: unreadable)` });
    assert.deepEqual(asked, ['run']); assert.equal(sleeps.length, 0);
  }
});

for (const change of [{ id: 999 }, { run_attempt: 3 }, { repository: { id: 999 } }]) {
  test(`evidence wait rejects a changed identity on or after a queued reading: ${JSON.stringify(change)}`, async () => {
    for (const [readings, expected, waits] of [
      [[{ status: 'queued', ...change }], ['run'], 0],
      [['queued', { status: 'in_progress', ...change }], ['run', 'run'], 1],
      [['queued', { status: 'queued', ...change }], ['run', 'run'], 1],
      [['in_progress', { status: 'queued', ...change }], ONE_POLL, 0],
      [['in_progress', { status: 'in_progress', ...change }], ONE_POLL, 0],
    ]) {
      const { outcome, asked, sleeps } = await scriptedWait(fixture(), readings);
      assert.deepEqual(outcome, { refusal: INACTIVE });
      assert.deepEqual(asked, expected); assert.equal(sleeps.length, waits);
    }
  });
}

test('an in_progress reading that arrives after expiry cannot accept verified evidence', async () => {
  const f = fixture(); const expiry = Date.parse(f.request.expiresAt);
  const { outcome, asked } = await scriptedWait(f, ['in_progress'],
    { onRead: (reads, clock) => { if (reads === 2) clock.now = expiry + 1; } });
  assert.deepEqual(outcome, { refusal: 'Error: GPU request expired before acceptance' });
  assert.deepEqual(asked, ONE_POLL);
});

test('the second reading of a poll comes after verification: a bad receipt is refused before the run is read again', async () => {
  const f = fixture(); f.status = { ...f.status, description: `sha256:${'0'.repeat(64)}` };
  const { outcome, asked } = await scriptedWait(f, ['in_progress', 'completed']);
  assert.deepEqual(outcome, { refusal: 'Error: Evidence bundle digest mismatch' });
  assert.deepEqual(asked, ['run', 'statuses', 'receipt']);
});

test('a receipt whose bytes are not the blob its status names is refused before the run is read again', async () => {
  const f = fixture(); f.bundleBytes = Buffer.concat([f.bundleBytes, Buffer.from(' ')]);
  const { outcome, asked } = await scriptedWait(f, ['in_progress', 'completed']);
  assert.deepEqual(outcome, { refusal: 'Error: Git blob identity mismatch' });
  assert.deepEqual(asked, ['run', 'statuses', 'receipt']);
});

test('a status still pending at expiry is reported as evidence not received, and no receipt is fetched', async () => {
  const f = fixture();
  const { outcome, asked } = await scriptedWait(f, ['in_progress'], { status: { ...f.status, state: 'pending' } });
  assert.deepEqual(outcome, { refusal: 'Error: GPU evidence was not received before expiry' });
  assert.ok(asked.length > 100 && asked.length % 2 === 0);
  assert.ok(asked.every((call, at) => call === (at % 2 === 0 ? 'run' : 'statuses')));
});

test('a run read that fails ends the wait at once: a failed read is not a queued reading', async () => {
  const failed = () => new Error('GitHub read failed (502)');
  for (const [readings, expected, waits] of [
    [[failed()], ['run'], 0],
    [['in_progress', failed()], ONE_POLL, 0],
    [['queued', failed()], ['run', 'run'], 1],
  ]) {
    const { outcome, asked, sleeps } = await scriptedWait(fixture(), readings);
    assert.deepEqual(outcome, { refusal: 'Error: GitHub read failed (502)' });
    assert.deepEqual(asked, expected); assert.equal(sleeps.length, waits);
  }
});

test('the job log says once that polls are being held back, and again only after a poll that was not', async () => {
  // Two queued readings in a row are one stretch; a poll that is not held back ends it.
  const one = await scriptedWait(fixture(), ['queued', 'queued', 'in_progress']);
  assert.deepEqual(one.outcome, ACCEPTED); assert.deepEqual(one.notes, [HELD_NOTE]);
  const afterVerification = await scriptedWait(fixture(), ['in_progress', 'queued', 'in_progress', 'in_progress']);
  assert.deepEqual(afterVerification.outcome, ACCEPTED); assert.deepEqual(afterVerification.notes, [HELD_NOTE]);
  const two = await scriptedWait(fixture(), ['queued', 'in_progress', 'queued', 'in_progress'], { status: null });
  assert.deepEqual(two.outcome, { refusal: 'Error: GPU evidence was not received before expiry' });
  assert.deepEqual(two.notes, [HELD_NOTE, HELD_NOTE]);
  const none = await scriptedWait(fixture(), ['in_progress']);
  assert.deepEqual(none.outcome, ACCEPTED); assert.deepEqual(none.notes, []);
});

test('a note that cannot be written does not end the wait', async () => {
  const { outcome, asked } = await scriptedWait(fixture(), ['queued', 'in_progress'], { note: () => { throw new Error('write EPIPE'); } });
  assert.deepEqual(outcome, ACCEPTED); assert.deepEqual(asked, ['run', ...ONE_POLL]);
});

test('with no note given, the held-back poll is said in one line on the job\'s standard output', () => {
  // The real default, in a process of its own: the first reading is queued, and the pause that
  // would follow ends the script.
  const script = `import { waitForEvidence } from ${JSON.stringify(new URL('./hosted-gate.mjs', import.meta.url).href)};
    const request = { runId: '7', runAttempt: '1', repositoryId: 3, expiresAt: '2999-01-01T00:00:00.000Z' };
    const api = { get: async (path) => (path.includes('/jobs?') ? { jobs: [] } : { id: 7, run_attempt: 1, repository: { id: 3 }, status: 'queued' }) };
    await waitForEvidence({ api, request, now: () => 0, sleep: async () => { throw new Error('stop after the note'); } })
      .catch((error) => { process.stderr.write(error.message); });`;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30_000 });
  assert.deepEqual({ status: run.status, stdout: run.stdout, stderr: run.stderr }, { status: 0, stdout: `${HELD_NOTE}\n`, stderr: 'stop after the note' });
});

test('a worker failure published while the run reads queued is refused on the next in_progress reading', async () => {
  const f = fixture();
  const { outcome, asked, sleeps } = await scriptedWait(f, ['queued', 'in_progress'], { status: { ...f.status, state: 'failure' } });
  assert.deepEqual(outcome, { refusal: 'Error: GPU worker reported failure' });
  assert.deepEqual(asked, ['run', 'run', 'statuses']); assert.deepEqual(sleeps, [20_000]);
});
test('wait accepts only fetched content-addressed raw evidence while the attempt is live', async () => {
  const f = fixture(); const result = await waitForEvidence({ ...f, api: fakeApi(f), now: () => f.nowMs,
    sleep: async () => { throw new Error('A live attempt whose evidence is published needs no wait'); } });
  assert.equal(result.verification.casesPassedOnce, 5); assert.ok(result.bundleBytes.equals(f.bundleBytes));
});
test('reader forbids arbitrary hosts/redirect following and does not expose token in failures', async () => {
  let options;
  const reader = new GitHubReader('SYNTHETIC_SECRET', async (_url, init) => { options = init; return new Response('denied', { status: 403 }); });
  await assert.rejects(reader.get('/repos/other/other'), /Untrusted API/u);
  await assert.rejects(reader.get(`/repos/${REPOSITORY}`), /^Error: GitHub read failed \(403\)$/u);
  assert.equal(options.redirect, 'error');
});
test('fresh preparation never overwrites an existing job and seals exact bytes', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'venviewer-hosted-gpu-unit-'));
  try {
    const f = fixture(); const path = join(parent, 'job'); await prepareDirectory(path, f);
    const ready = JSON.parse(await readFile(join(path, 'READY.json'), 'utf8'));
    assert.equal(ready.requestSha256, sha256(f.requestBytes));
    await assert.rejects(prepareDirectory(path, f), /EEXIST/u);
    assert.deepEqual(await readFile(join(path, 'request.json')), f.requestBytes);
  } finally {
    assert.equal(dirname(resolve(parent)), resolve(tmpdir()));
    assert.ok(basename(parent).startsWith('venviewer-hosted-gpu-unit-'));
    await rm(parent, { recursive: true, force: true });
  }
});
