import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { POLICY, parseJson, sha256 } from './verify-receipt.mjs';
import { makeRequest, REPOSITORY, GPU_JOB_NAME, LONGEST_REQUEST_MS } from './hosted-gate.mjs';
import { authenticateMetadata, compareRequestFiles, requestArtifact, validateWorkerEvidence, publishResult, githubClient,
  READ_TIMEOUT_MS, BLOB_POST_TIMEOUT_MS, STATUS_POST_TIMEOUT_MS } from './publish-result.mjs';

// Every GitHub identity/status/source envelope below is synthetic and all calls
// are injected. Retained renderer samples are not newly authenticated evidence.
const retained = readFileSync(new URL('./fixtures/retained-rtx4090-results.json', import.meta.url));
const profileBytes = readFileSync(new URL('./worker-profile.json', import.meta.url));
const profile = parseJson(profileBytes);
const verifierSha256 = sha256(readFileSync(new URL('./verify-receipt.mjs', import.meta.url)));
const encode = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
function fixture() {
  const results = parseJson(retained), start = Date.parse(results.stats.startTime);
  const paths = ['package.json', 'pnpm-lock.yaml', 'packages/web/package.json', 'packages/web/playwright.config.ts',
    'packages/web/e2e/twin-performance.spec.ts', 'packages/web/src/twin/__fixtures__/twin-fixture.ts',
    'packages/web/src/twin/shell/twin-rooms.ts', 'packages/web/src/twin/twin-copy.ts',
    ...['run-worker.py', 'worker-inner.sh', 'probe-runtime.cjs', 'gpu-tests.txt'].map(name => `.github/gpu/${name}`)];
  const sourceHashes = Object.fromEntries(paths.map(path => [path, 'a'.repeat(64)]));
  sourceHashes['packages/web/e2e/twin-performance.spec.ts'] = POLICY.benchmarkSha256;
  const source = { repository: REPOSITORY, commitSha: '1'.repeat(40), treeSha: '2'.repeat(40), sourceHashes };
  const repository = { full_name: REPOSITORY, private: false, id: 123, owner: { id: 456, login: 'codemaker66', type: 'User' } };
  const user = { ...repository.owner };
  const run = { id: 12345, run_attempt: 2, head_sha: source.commitSha, repository: { id: 123 }, status: 'in_progress',
    event: 'pull_request', path: '.github/workflows/ci.yml' };
  const prepared = makeRequest({ source, profile, profileBytes, verifierSha256, repository,
    context: { runId: '12345', runAttempt: '2', commitSha: source.commitSha }, nowMs: start - 2000, nonce: 'S'.repeat(32) });
  const sourceCheck = { commitSha: source.commitSha, treeSha: source.treeSha, checkedFiles: paths.length, state: 'pass' };
  const runtime = { schemaVersion: 1, renderer: profile.renderer, runtime: profile.runtime };
  const worker = { sourceBefore: structuredClone(sourceCheck), sourceAfter: structuredClone(sourceCheck),
    runtimeBefore: structuredClone(runtime), runtimeAfter: structuredClone(runtime), resultsBytes: retained,
    execution: { schemaVersion: 1, requestSha256: sha256(prepared.requestBytes), runNonce: prepared.request.runNonce,
      source, exitCode: 0, startedAt: new Date(start - 1000).toISOString(),
      endedAt: new Date(Math.ceil(start + results.stats.duration + 1000)).toISOString(), elapsedMs: results.stats.duration + 2000,
      exclusiveBenchmarkLease: true, bwrapSha256: '52231e1caf55bcbc667b269f49c63599a6f7db4767ae6a039580d0ff853db712',
      runnerHashes: Object.fromEntries(['run-worker.py', 'worker-inner.sh', 'probe-runtime.cjs', 'gpu-tests.txt'].map(name => [name, 'a'.repeat(64)])) } };
  const local = { 'request.json': prepared.requestBytes, 'trusted.json': prepared.trustedBytes,
    'READY.json': encode({ schemaVersion: 1, requestSha256: sha256(prepared.requestBytes), trustedSha256: sha256(prepared.trustedBytes) }) };
  return { ...prepared, source, profile, worker, repository, user, run, local,
    admitted: { runId: '12345', attempt: '2', source: source.commitSha }, nowMs: start + 60_000 };
}

test('synthetic controller envelope retains five actual unchanged sample checks', () => {
  const result = validateWorkerEvidence(fixture());
  assert.equal(result.verification.casesPassedOnce, 5);
  assert.ok(Buffer.from(parseJson(result.bundleBytes).resultsBase64, 'base64').equals(retained));
});
for (const [name, change, pattern] of [
  ['source-before count', f => { f.worker.sourceBefore.checkedFiles--; }, /source-before/u],
  ['source-after state', f => { f.worker.sourceAfter.state = 'fail'; }, /source-after/u],
  ['request nonce', f => { f.worker.execution.runNonce = 'T'.repeat(32); }, /assigned job/u],
  ['request digest', f => { f.worker.execution.requestSha256 = 'f'.repeat(64); }, /assigned job/u],
  ['nonzero process exit', f => { f.worker.execution.exitCode = 1; }, /assigned job/u],
  ['missing benchmark lease', f => { f.worker.execution.exclusiveBenchmarkLease = false; }, /assigned job/u],
  ['changed external runner', f => { f.worker.execution.runnerHashes['worker-inner.sh'] = 'f'.repeat(64); }, /helper/u],
  ['changed sandbox', f => { f.worker.execution.bwrapSha256 = 'f'.repeat(64); }, /sandbox/u],
  ['wrong actual browser', f => { f.worker.runtimeBefore.runtime.chromium = '1.2.3'; }, /initial runtime/u],
  ['changed final adapter', f => { f.worker.runtimeAfter.renderer = 'SwiftShader'; }, /final runtime/u],
  ['expired request', f => { f.nowMs = Date.parse(f.request.expiresAt); }, /lifetime/u],
  ['fabricated duration', f => { f.worker.execution.elapsedMs = 1; }, /elapsed|monotonic|duration/iu],
]) test(`rejects ${name}`, () => { const f = fixture(); change(f); assert.throws(() => validateWorkerEvidence(f), pattern); });
test('raw report tamper is rejected before publication', () => {
  const f = fixture(); const report = parseJson(retained); report.suites[0].specs.pop(); f.worker.resultsBytes = encode(report);
  assert.throws(() => validateWorkerEvidence(f), /exactly five/u);
});
test('metadata rejects different user, attempt and workflow', () => {
  const f = fixture(); authenticateMetadata(f);
  assert.throws(() => authenticateMetadata({ ...f, user: { ...f.user, id: 777 } }), /operator/u);
  assert.throws(() => authenticateMetadata({ ...f, run: { ...f.run, run_attempt: 3 } }), /attempt/u);
  assert.throws(() => authenticateMetadata({ ...f, run: { ...f.run, path: '.github/workflows/other.yml' } }), /attempt/u);
});
test('original hosted bytes must match all three local request files exactly', () => {
  const f = fixture(); compareRequestFiles(f.local, f.local);
  assert.throws(() => compareRequestFiles(f.local, { ...f.local, 'trusted.json': Buffer.from('{}') }), /hosted artifact/u);
  assert.throws(() => compareRequestFiles(f.local, { ...f.local, 'extra': Buffer.from('x') }), /fields/u);
});
test('artifact discovery rejects duplicates and another source', async () => {
  const f = fixture(); const artifact = { id: 42, name: 'gpu-request-12345-2', expired: false, size_in_bytes: 500,
    digest: `sha256:${'f'.repeat(64)}`, created_at: f.request.issuedAt,
    workflow_run: { id: 12345, repository_id: 123, head_sha: f.run.head_sha } };
  assert.equal((await requestArtifact({ get: async () => ({ artifacts: [artifact] }) }, f.request, f.run)).id, 42);
  await assert.rejects(requestArtifact({ get: async () => ({ artifacts: [artifact, artifact] }) }, f.request, f.run), /Exactly one/u);
  artifact.workflow_run.head_sha = '3'.repeat(40);
  await assert.rejects(requestArtifact({ get: async () => ({ artifacts: [artifact] }) }, f.request, f.run), /another source/u);
});
test('GitHub command injection sends structured bodies on stdin without shell interpolation', async () => {
  let captured;
  const api = githubClient(async (args, options) => { captured = { args, options }; return Buffer.from('{"ok":true}'); });
  await api.post(`/repos/${REPOSITORY}/git/blobs`, { content: '$(never execute)' });
  assert.equal(captured.args.includes('$(never execute)'), false);
  assert.equal(parseJson(captured.options.input).content, '$(never execute)');
});

async function temporary(testBody) {
  const parent = await mkdtemp(join(tmpdir(), 'venviewer-publisher-unit-'));
  try { await testBody(parent); } finally {
    assert.equal(dirname(resolve(parent)), resolve(tmpdir())); assert.ok(basename(parent).startsWith('venviewer-publisher-unit-'));
    await rm(parent, { recursive: true, force: true });
  }
}
// A synthetic GitHub: statuses it holds are listed newest first, as the real API lists them, and a
// fake clock moves only when a scripted call or an injected pause says so. Each POST takes the next
// scripted outcome for its kind; with none left, GitHub accepts it and answers.
const timedOut = () => { throw new Error('GitHub command timed out'); };
const acceptedButTimedOut = (body, github) => { github.accept(body); github.clock.ms += STATUS_POST_TIMEOUT_MS; timedOut(); };
const lostBeforeGitHub = (spentMs) => (_body, github) => { github.clock.ms += spentMs; timedOut(); };
const blobResponse = (body) => {
  const bytes = Buffer.from(body.content, 'base64');
  const sha = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  return { sha, url: `https://api.github.com/repos/${REPOSITORY}/git/blobs/${sha}` };
};
const blobAnsweredAfter = (move) => (body, github) => { move(github); return blobResponse(body); };
async function publicationFixture(parent, { blob = [], status = [], readFaults = {}, callCap = 150 } = {}) {
  const f = fixture(), requestDir = join(parent, 'request'), workerOutput = join(parent, 'worker'), repo = join(parent, 'repo');
  for (const path of [requestDir, workerOutput, repo]) await mkdir(path);
  for (const [name, bytes] of Object.entries(f.local)) await writeFile(join(requestDir, name), bytes);
  for (const [field, name] of Object.entries({ sourceBefore: 'source-before.json', sourceAfter: 'source-after.json',
    runtimeBefore: 'runtime-before.json', runtimeAfter: 'runtime-after.json', execution: 'execution.json' })) await writeFile(join(workerOutput, name), encode(f.worker[field]));
  await writeFile(join(workerOutput, 'results.json'), retained);
  const archive = Buffer.from('SYNTHETIC ZIP; injected decoder only'); const posts = [], sleeps = [], held = [];
  const clock = { ms: f.nowMs };
  const github = { clock, held,
    accept: (body) => { const created = { ...body, id: 900 + held.length, creator: f.user, created_at: new Date(clock.ms).toISOString() };
      held.push(created); return created; },
    hold: (statusRecord) => { held.push(statusRecord); } };
  // Reads made after the first POST (so after the intent) can be scripted to time out, a number of times per kind:
  // of the run, of the statuses once one was sent (`statuses`), and of the statuses before that (`statusesBefore`).
  const faults = { run: 0, statuses: 0, statusesBefore: 0, ...readFaults };
  const readFault = (kind) => { if (posts.length > 0 && faults[kind] > 0) { faults[kind]--; clock.ms += READ_TIMEOUT_MS; timedOut(); } };
  const statusesFault = () => { readFault(posts.some((post) => post.path.includes('/statuses/')) ? 'statuses' : 'statusesBefore'); };
  // An ordinary publication asks this GitHub about twenty things, so a loop that never ends in the
  // code under test ends here, quickly, instead of hanging the file. A test that reads the
  // statuses after each of a request's worth of waits asks for a higher cap.
  let calls = 0; const counted = () => { assert.ok(++calls <= callCap, `The publisher made more than ${callCap} GitHub calls`); };
  const api = { get: async (path) => {
    counted();
    if (path === '/user') return f.user;
    if (path === `/repos/${REPOSITORY}`) return f.repository;
    if (path.endsWith('/artifacts?per_page=100&page=1')) return { artifacts: [{ id: 42, name: 'gpu-request-12345-2', expired: false,
      size_in_bytes: archive.length, digest: `sha256:${sha256(archive)}`, created_at: f.request.issuedAt,
      workflow_run: { id: 12345, repository_id: 123, head_sha: f.run.head_sha } }] };
    if (path.endsWith('/actions/runs/12345')) { readFault('run'); return f.run; }
    if (path.endsWith('/actions/runs/12345/attempts/2/jobs?per_page=100&page=1')) return { total_count: 1, jobs: [{ id: 5, name: GPU_JOB_NAME,
      run_id: 12345, run_attempt: 2, head_sha: f.run.head_sha, status: 'in_progress', conclusion: null }] };
    if (path.includes('/actions/artifacts/')) return archive;
    if (path.includes('/commits/') && path.includes('/statuses?')) { statusesFault(); return structuredClone([...held].reverse()); }
    if (path.includes('/commits/')) return { sha: f.source.commitSha, commit: { tree: { sha: f.source.treeSha } } };
    throw new Error('Unexpected test GET');
  }, post: async (path, body, options) => {
    counted();
    posts.push({ path, body: structuredClone(body), options, at: clock.ms });
    const isBlob = path.endsWith('/git/blobs'), outcome = (isBlob ? blob : status).shift();
    if (outcome !== undefined) return outcome(body, github);
    return isBlob ? blobResponse(body) : github.accept(body);
  } };
  const nonces = join(parent, 'nonces');
  return { f, posts, sleeps, github, nonces, expiresMs: Date.parse(f.request.expiresAt),
    statusPosts: () => posts.filter((post) => post.path.includes('/statuses/')),
    blobPosts: () => posts.filter((post) => post.path.endsWith('/git/blobs')),
    options: { requestDir, workerOutput, repo, runId: '12345', attempt: '2', source: f.source.commitSha },
    // The pause counts as well as the fake GitHub: a publisher that read a failed read again without end would
    // swallow that GitHub's refusal with the failure, and no request lives long enough for a thousand pauses.
    dependencies: { api, now: () => clock.ms, sleep: async (ms) => { assert.ok(sleeps.length < 1_000, 'The publisher paused more often than any request allows'); sleeps.push(ms); clock.ms += ms; },
      independentSource: async () => ({ source: f.source, nonceDirectory: nonces }), decodeArchive: async () => f.local } };
}
const evidence = (f, name) => join(f.options.workerOutput, 'publisher-evidence', name);
// The intent is written once, before the first POST, and nothing after it writes or removes one.
async function assertSingleUntouchedIntent(f) {
  const names = await readdir(f.nonces); assert.deepEqual(names, [`12345-2-${'S'.repeat(32)}.json`]);
  const ledger = await readFile(join(f.nonces, names[0]));
  assert.deepEqual(ledger, await readFile(evidence(f, 'publication-intent.json')));
  assert.equal(parseJson(ledger).state, 'publication-started-inspect-before-retry');
}
const exists = (path) => stat(path).then(() => true, () => false);

test('mocked publication creates intent before two writes and retains raw authenticated receipts', () => temporary(async (parent) => {
  const f = await publicationFixture(parent); const result = await publishResult(f.options, f.dependencies);
  assert.equal(result.state, 'published'); assert.equal(f.posts.length, 2);
  const marker = parseJson(await readFile(join(parent, 'nonces', `12345-2-${'S'.repeat(32)}.json`)));
  assert.equal(marker.state, 'publication-started-inspect-before-retry');
  assert.equal(parseJson(await readFile(join(result.evidenceDir, 'published.json'))).statusId, 900);
  assert.deepEqual(f.posts.map((post) => post.options.timeoutMs), [120_000, 60_000]);
  assert.deepEqual(f.sleeps, []);
}));
test('POSTs carry their own time limits through the gh channel; reads keep 30 seconds', async () => {
  const limits = [];
  const api = githubClient(async (_args, options) => { limits.push(options.timeoutMs); return Buffer.from('{"ok":true}'); });
  await api.get('/user');
  await api.post(`/repos/${REPOSITORY}/git/blobs`, { content: 'x' }, { timeoutMs: BLOB_POST_TIMEOUT_MS });
  await api.post(`/repos/${REPOSITORY}/statuses/${'1'.repeat(40)}`, { state: 'success' }, { timeoutMs: STATUS_POST_TIMEOUT_MS });
  assert.deepEqual(limits, [READ_TIMEOUT_MS, 120_000, 60_000]);
  assert.ok(BLOB_POST_TIMEOUT_MS > 30_000 && STATUS_POST_TIMEOUT_MS > 30_000);
});
test('uncertain blob POSTs re-send identical content-addressed bytes, keep the intent and refuse a second run', () => temporary(async (parent) => {
  const f = await publicationFixture(parent, { blob: Array.from({ length: 4 }, () => lostBeforeGitHub(BLOB_POST_TIMEOUT_MS)) });
  await assert.rejects(publishResult(f.options, f.dependencies), /blob upload stayed uncertain after 4 identical sends/u);
  assert.equal(f.blobPosts().length, 4); assert.equal(f.statusPosts().length, 0);
  for (const post of f.blobPosts()) assert.deepEqual(post.body, f.blobPosts()[0].body);
  assert.equal(parseJson(await readFile(evidence(f, 'blob-post-1-uncertain.json'))).outcome, 'GitHub command timed out');
  await assertSingleUntouchedIntent(f);
  await assert.rejects(publishResult(f.options, f.dependencies), /Unknown worker output/u);
  assert.equal(f.posts.length, 4);
}));
test('an uncertain blob POST that GitHub answers on the second identical send goes on to publish', () => temporary(async (parent) => {
  const f = await publicationFixture(parent, { blob: [lostBeforeGitHub(BLOB_POST_TIMEOUT_MS)] });
  assert.equal((await publishResult(f.options, f.dependencies)).state, 'published');
  assert.equal(f.blobPosts().length, 2); assert.deepEqual(f.blobPosts()[1].body, f.blobPosts()[0].body);
  assert.equal(f.statusPosts().length, 1); await assertSingleUntouchedIntent(f);
}));

// The 3 Dec 2026 failure, replayed (review case X1): the blob was answered with 1,177,350 ms of the
// request left, then the run re-check read timed out after 30 s and no status POST was sent. A read
// changes nothing, so it is read again after 15 s, and one status follows with most of the lifetime left.
const DEC3_LEFT_AFTER_BLOB_MS = 1_177_350;
test('the 3 Dec 2026 replay: a run re-check read that times out after the blob is read again, and one status is sent', () => temporary(async (parent) => {
  let f; f = await publicationFixture(parent, { readFaults: { run: 1 },
    blob: [blobAnsweredAfter((github) => { github.clock.ms = f.expiresMs - DEC3_LEFT_AFTER_BLOB_MS; })] });
  assert.equal((await publishResult(f.options, f.dependencies)).state, 'published');
  assert.equal(f.statusPosts().length, 1); assert.deepEqual(f.sleeps, [15_000]);
  assert.ok(f.expiresMs - f.statusPosts()[0].at > 1_100_000);
  await assertSingleUntouchedIntent(f);
}));
test('a statuses read that times out twice is made a third time and finds the status (review case X10)', () => temporary(async (parent) => {
  const f = await publicationFixture(parent, { status: [acceptedButTimedOut], readFaults: { statuses: 2 } });
  assert.equal((await publishResult(f.options, f.dependencies)).state, 'published');
  assert.equal(f.statusPosts().length, 1); assert.deepEqual(f.sleeps, [15_000, 15_000, 30_000]);
  await assertSingleUntouchedIntent(f);
}));
test('three run re-check reads that all time out end publication with no status sent: three reads in all (review case X11)', () => temporary(async (parent) => {
  const f = await publicationFixture(parent, { readFaults: { run: 3 } });
  await assert.rejects(publishResult(f.options, f.dependencies), /^Error: GitHub command timed out$/u);
  assert.equal(f.statusPosts().length, 0); assert.deepEqual(f.sleeps, [15_000, 30_000]);
  assert.equal(await exists(evidence(f, 'published.json')), false);
  await assertSingleUntouchedIntent(f);
}));
test('an uncertain status POST is not sent again while GitHub\'s statuses cannot be read', () => temporary(async (parent) => {
  const f = await publicationFixture(parent, { status: [lostBeforeGitHub(STATUS_POST_TIMEOUT_MS)], readFaults: { statuses: 3 } });
  await assert.rejects(publishResult(f.options, f.dependencies), /statuses could not be read; inspect GitHub before any retry/u);
  assert.equal(f.statusPosts().length, 1);
  assert.equal(await exists(evidence(f, 'published.json')), false);
  await assertSingleUntouchedIntent(f);
}));

// Case a: GitHub took the status but no response reached the publisher.
test('a status GitHub accepted before the response timed out is found on re-read, recorded, and never sent twice', () => temporary(async (parent) => {
  const f = await publicationFixture(parent, { status: [acceptedButTimedOut] });
  const result = await publishResult(f.options, f.dependencies);
  assert.equal(result.state, 'published'); assert.equal(result.statusId, 900);
  assert.equal(f.statusPosts().length, 1);
  assert.equal(f.github.held.length, 1);
  assert.equal(parseJson(await readFile(evidence(f, 'status-post-1-uncertain.json'))).outcome, 'GitHub command timed out');
  const read = parseJson(await readFile(evidence(f, 'status-read-1.json')));
  assert.equal(read.verdict, 'this-publication'); assert.equal(read.status.id, 900);
  assert.equal(parseJson(await readFile(evidence(f, 'published.json'))).statusId, 900);
  assert.equal(await exists(evidence(f, 'status-response.json')), false);
  assert.deepEqual(f.sleeps, [15_000]);
  await assertSingleUntouchedIntent(f);
}));

// Case b: the status POST never reached GitHub.
test('a status POST lost before GitHub is absent on re-read and is sent once more, identically, then recorded', () => temporary(async (parent) => {
  const f = await publicationFixture(parent, { status: [lostBeforeGitHub(STATUS_POST_TIMEOUT_MS)] });
  const result = await publishResult(f.options, f.dependencies);
  assert.equal(result.state, 'published');
  const [first, second, ...rest] = f.statusPosts();
  assert.equal(rest.length, 0); assert.ok(second);
  assert.deepEqual(second.body, first.body);
  assert.deepEqual([first.options.timeoutMs, second.options.timeoutMs], [60_000, 60_000]);
  assert.ok(second.at >= first.at + STATUS_POST_TIMEOUT_MS + 15_000);
  assert.equal(parseJson(await readFile(evidence(f, 'status-read-1.json'))).verdict, 'absent');
  assert.equal(parseJson(await readFile(evidence(f, 'status-response.json'))).id, 900);
  assert.equal(parseJson(await readFile(evidence(f, 'published.json'))).statusId, 900);
  assert.equal(f.github.held.length, 1);
  await assertSingleUntouchedIntent(f);
}));

// The re-send is identical on the wire, not only as an object (review case X2): the status POSTs go
// through the real githubClient encoding, and the two stdin bodies are compared byte for byte.
test('the re-sent status is byte for byte the first through the real gh channel encoding (review case X2)', () => temporary(async (parent) => {
  const f = await publicationFixture(parent, { status: [lostBeforeGitHub(STATUS_POST_TIMEOUT_MS)] });
  const injected = f.dependencies.api, sent = [];
  const command = async (args, { input, timeoutMs }) => {
    const [path, method] = [args[3], args[5]];
    if (method === 'GET') { const value = await injected.get(path); return Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value)); }
    sent.push({ path, input, timeoutMs });
    return Buffer.from(JSON.stringify(await injected.post(path, JSON.parse(input.toString('utf8')), { timeoutMs })));
  };
  assert.equal((await publishResult(f.options, { ...f.dependencies, api: githubClient(command) })).state, 'published');
  const statuses = sent.filter((post) => post.path.includes('/statuses/'));
  assert.equal(statuses.length, 2); assert.ok(statuses[0].input.equals(statuses[1].input));
  assert.deepEqual(statuses.map((post) => post.timeoutMs), [60_000, 60_000]);
}));

// Case c: the request expires while a POST is uncertain.
for (const phase of ['status', 'blob']) test(`an uncertain ${phase} POST that outlives the request fails cleanly and nothing is POSTed after expiry`, () => temporary(async (parent) => {
  let f; const pastExpiry = (_body, github) => { github.clock.ms = f.expiresMs + 1; timedOut(); };
  f = await publicationFixture(parent, { [phase]: [pastExpiry] });
  await assert.rejects(publishResult(f.options, f.dependencies), /expired/u);
  assert.equal((phase === 'status' ? f.statusPosts() : f.blobPosts()).length, 1);
  assert.equal(f.statusPosts().length, phase === 'status' ? 1 : 0);
  for (const post of f.posts) assert.ok(post.at < f.expiresMs);
  assert.equal(f.github.held.length, 0);
  assert.equal(await exists(evidence(f, 'published.json')), false);
  if (phase === 'status') assert.equal(parseJson(await readFile(evidence(f, 'status-read-1.json'))).verdict, 'absent');
  await assertSingleUntouchedIntent(f);
}));

test('a blob answered only after expiry is followed by no status POST at all (review case X5)', () => temporary(async (parent) => {
  let f; f = await publicationFixture(parent, { blob: [blobAnsweredAfter((github) => { github.clock.ms = f.expiresMs + 1; })] });
  await assert.rejects(publishResult(f.options, f.dependencies), /Request expired after blob upload; success was not published/u);
  assert.equal(f.blobPosts().length, 1); assert.equal(f.statusPosts().length, 0);
  assert.equal(await exists(evidence(f, 'blob-response.json')), true);
  assert.equal(await exists(evidence(f, 'published.json')), false);
  await assertSingleUntouchedIntent(f);
}));

// Case d: GitHub holds a status for the same SHA and run attempt under another nonce, or another
// publication's pointer under this context. It is never counted as this publication's.
for (const [name, foreign, outcome] of [
  ['another nonce for the same SHA and run attempt, carrying this pointer', (body) => ({ ...body,
    context: `venviewer-gpu/12345/2/${'T'.repeat(32)}` }), 'resent'],
  ['a nonce that differs only in letter case, so the context compares equal without case', (body) => ({ ...body,
    context: `venviewer-gpu/12345/2/${'s'.repeat(32)}` }), 'refused'],
  ['this exact context with another publication\'s digest and blob', (body) => ({ ...body, description: `sha256:${'e'.repeat(64)}`,
    target_url: `https://api.github.com/repos/${REPOSITORY}/git/blobs/${'e'.repeat(40)}` }), 'refused'],
]) test(`a status under ${name} is never counted as this publication's`, () => temporary(async (parent) => {
  const f = await publicationFixture(parent, { status: [(body, github) => {
    github.hold({ ...foreign(body), id: 800, creator: f.f.user, created_at: new Date(github.clock.ms).toISOString() });
    github.clock.ms += STATUS_POST_TIMEOUT_MS; timedOut();
  }] });
  if (outcome === 'resent') {
    const result = await publishResult(f.options, f.dependencies);
    assert.notEqual(result.statusId, 800); assert.equal(result.statusId, 901);
    assert.equal(f.statusPosts().length, 2); assert.deepEqual(f.statusPosts()[1].body, f.statusPosts()[0].body);
    assert.equal(parseJson(await readFile(evidence(f, 'status-read-1.json'))).verdict, 'absent');
    assert.equal(parseJson(await readFile(evidence(f, 'published.json'))).statusId, 901);
  } else {
    await assert.rejects(publishResult(f.options, f.dependencies), /Another status holds this request's context/u);
    assert.equal(f.statusPosts().length, 1);
    const read = parseJson(await readFile(evidence(f, 'status-read-1.json')));
    assert.equal(read.verdict, 'another-status'); assert.equal(read.status.id, 800);
    assert.equal(await exists(evidence(f, 'published.json')), false);
  }
  await assertSingleUntouchedIntent(f);
}));
// This publication's exact body is not enough: the creator must be the operator (review case X3), and
// the state must be success (review case X4). validateStatus guards the first, thisPublication the second.
test('this publication\'s exact status under another creator is never recorded as published (review case X3)', () => temporary(async (parent) => {
  const f = await publicationFixture(parent, { status: [(body, github) => {
    github.hold({ ...body, id: 700, creator: { id: 999, login: 'synthetic-other-actor', type: 'User' }, created_at: new Date(github.clock.ms).toISOString() });
    github.clock.ms += STATUS_POST_TIMEOUT_MS; timedOut();
  }] });
  await assert.rejects(publishResult(f.options, f.dependencies), /Status creator is not the trusted operator/u);
  assert.equal(f.statusPosts().length, 1);
  assert.equal(await exists(evidence(f, 'published.json')), false);
  await assertSingleUntouchedIntent(f);
}));
for (const state of ['pending', 'failure', 'error']) test(`a ${state} status with this exact context, digest and blob is never recorded as published (review case X4)`, () => temporary(async (parent) => {
  const f = await publicationFixture(parent, { status: [(body, github) => {
    github.hold({ ...body, state, id: 701, creator: f.f.user, created_at: new Date(github.clock.ms).toISOString() });
    github.clock.ms += STATUS_POST_TIMEOUT_MS; timedOut();
  }] });
  await assert.rejects(publishResult(f.options, f.dependencies), /Another status holds this request's context/u);
  assert.equal(f.statusPosts().length, 1);
  assert.equal(parseJson(await readFile(evidence(f, 'status-read-1.json'))).verdict, 'another-status');
  assert.equal(await exists(evidence(f, 'published.json')), false);
  await assertSingleUntouchedIntent(f);
}));

// The stated bounds: four status sends at most (review case X6), pauses between blob sends (X7), no
// re-send once the run has stopped (X8), and only the publisher's own wording in the evidence (X9).
test('four uncertain status sends, absent after each, are the cap: four identical sends with pauses of 15, 30, 60 and 60 s (review case X6)', () => temporary(async (parent) => {
  const f = await publicationFixture(parent, { status: Array.from({ length: 6 }, () => lostBeforeGitHub(STATUS_POST_TIMEOUT_MS)) });
  await assert.rejects(publishResult(f.options, f.dependencies), /Status stayed uncertain after 4 identical sends and is absent on GitHub/u);
  assert.equal(f.statusPosts().length, 4);
  for (const post of f.statusPosts()) assert.deepEqual(post.body, f.statusPosts()[0].body);
  assert.deepEqual(f.sleeps, [15_000, 30_000, 60_000, 60_000]);
  assert.equal(parseJson(await readFile(evidence(f, 'status-read-4.json'))).verdict, 'absent');
  assert.equal(await exists(evidence(f, 'published.json')), false);
  await assertSingleUntouchedIntent(f);
}));
test('uncertain blob sends pause 15, 30 and 60 s between them (review case X7)', () => temporary(async (parent) => {
  const f = await publicationFixture(parent, { blob: Array.from({ length: 4 }, () => lostBeforeGitHub(BLOB_POST_TIMEOUT_MS)) });
  await assert.rejects(publishResult(f.options, f.dependencies), /blob upload stayed uncertain/u);
  assert.equal(f.blobPosts().length, 4); assert.deepEqual(f.sleeps, [15_000, 30_000, 60_000]);
}));
test('a run that stops being in progress after an uncertain status POST gets no re-send (review case X8)', () => temporary(async (parent) => {
  const f = await publicationFixture(parent, { status: [(_body, github) => {
    f.f.run = { ...f.f.run, status: 'completed' }; github.clock.ms += STATUS_POST_TIMEOUT_MS; timedOut();
  }] });
  await assert.rejects(publishResult(f.options, f.dependencies), /Wrong or inactive CI attempt/u);
  assert.equal(f.statusPosts().length, 1);
  assert.equal(parseJson(await readFile(evidence(f, 'status-read-1.json'))).verdict, 'absent');
  assert.equal(await exists(evidence(f, 'published.json')), false);
  await assertSingleUntouchedIntent(f);
}));
test('response text in an error never reaches the evidence, only the publisher\'s own wording (review case X9)', () => temporary(async (parent) => {
  const leaked = 'synthetic-response-text';
  const f = await publicationFixture(parent, { status: [(_body, github) => {
    github.clock.ms += 1_000; throw new Error(`Unexpected token '<', "<html>${leaked}" is not valid JSON`);
  }] });
  assert.equal((await publishResult(f.options, f.dependencies)).state, 'published');
  assert.equal(parseJson(await readFile(evidence(f, 'status-post-1-uncertain.json'))).outcome, 'GitHub response could not be read');
  for (const name of await readdir(join(f.options.workerOutput, 'publisher-evidence'))) {
    assert.equal((await readFile(evidence(f, name))).includes(leaked), false, name);
  }
}));
test('archive reader accepts only exact regular request files and never extracts', () => {
  const helper = fileURLToPath(new URL('./read-request-zip.py', import.meta.url));
  const code = `import importlib.util,io,zipfile,stat,sys\ns=importlib.util.spec_from_file_location('reader',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)\ndef blob(names,symlink=False):\n b=io.BytesIO()\n with zipfile.ZipFile(b,'w') as z:\n  for n in names:\n   i=zipfile.ZipInfo(n);i.external_attr=((stat.S_IFLNK if symlink else stat.S_IFREG)|0o600)<<16;z.writestr(i,b'{}')\n return b.getvalue()\nassert set(m.read_request_zip(blob(['request.json','trusted.json','READY.json'])))==m.EXPECTED\nfor names,link in [(['../request.json','trusted.json','READY.json'],False),(['request.json','request.json','READY.json'],False),(['request.json','trusted.json','READY.json'],True)]:\n try:m.read_request_zip(blob(names,link));raise AssertionError('accepted unsafe archive')\n except ValueError:pass\nprint('4 archive cases passed')`;
  const result = execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', code, helper], { encoding: 'utf8', timeout: 15_000 });
  assert.match(result, /4 archive cases passed/u);
});

// GitHub reports a whole run as queued from the moment a later job of the same attempt is created
// until that job starts. The publisher reads the run at three points: before anything is prepared,
// before the intent is written, and before each status is sent. A queued reading of the admitted
// attempt whose GPU job is not in progress is read again and lets nothing proceed; every other
// reading is refused as before. A wait leaves what was known of GitHub's statuses as old as itself, so they
// are read again after it, and the run after them.
//
// scriptRun scripts what GitHub answers for the run: one entry per read, the last entry repeating.
// An entry is a status, the fields of a reading that differ from the admitted attempt's, or a
// function of the clock that gives either. `seen` records, for each read, the status answered and
// what had been written and sent by then; `seen.notes` holds what the publisher told its operator.
// `during(read)` runs as GitHub answers that read, for something that happens meanwhile.
// The attempt's GPU job is asked after every reading of the run (T-972). `gpu(asked, reading)` gives
// that job's status, or the fields that differ, each time. Unless a test says otherwise it has not
// started where the run reads queued, which leaves that reading one that waits, and it is in
// progress where the run is. `seen.jobs` counts the asking.
const JOBS_PATH = '/actions/runs/12345/attempts/2/jobs?per_page=100&page=1';
const jobsPage = (f, entry) => ({ total_count: 1, jobs: [{ id: 5, name: GPU_JOB_NAME, run_id: 12345, run_attempt: 2,
  head_sha: f.f.run.head_sha, conclusion: null, ...(typeof entry === 'object' ? entry : { status: entry }) }] });
function scriptRun(f, readings, during = () => {}, gpu = (asked, reading) => (reading === 'queued' ? 'queued' : 'in_progress')) {
  const seen = []; seen.notes = []; seen.jobs = 0; const get = f.dependencies.api.get;
  f.dependencies.note = (text) => { seen.notes.push(text); };
  f.dependencies.api.get = async (path) => {
    if (path.endsWith(JOBS_PATH)) {
      assert.ok(++seen.jobs < 1_000, 'The GPU job was asked for more often than any request lifetime allows');
      return jobsPage(f, gpu(seen.jobs, seen.at(-1)?.status));
    }
    if (!path.endsWith('/actions/runs/12345')) return get(path);
    // A request lives 25 minutes, read every 5 s at most: far fewer reads than this. A wait that
    // does not end in the code under test ends here instead.
    assert.ok(seen.length < 1_000, 'The scripted run was read more often than any request lifetime allows');
    let entry = readings[Math.min(seen.length, readings.length - 1)];
    if (typeof entry === 'function') entry = entry(f.github.clock.ms);
    const reading = { ...f.f.run, ...(typeof entry === 'object' ? entry : { status: entry }) };
    seen.push({ status: reading.status, at: f.github.clock.ms, posts: f.posts.length,
      intent: await exists(evidence(f, 'publication-intent.json')) });
    await during(seen.length);
    return reading;
  };
  return seen;
}
const refusalOf = (f) => publishResult(f.options, f.dependencies).then(() => 'published', (error) => String(error));
const RUN_READS = [['before anything is prepared', []], ['before the intent is written', ['in_progress']],
  ['before the status is sent', ['in_progress', 'in_progress']]];
const QUEUED_PAUSE_MS = 5_000;
const WAIT_NOTE = "The attempt's GPU job does not read in progress. Reading the run and the job again every 5 s until it does or the request expires.";
// A status under this request's context that this publication did not send.
const foreignStatus = (f) => ({ id: 800, state: 'failure', context: f.f.request.statusContext, creator: f.f.user,
  description: 'not this publication', target_url: 'https://example.invalid/', created_at: new Date(f.github.clock.ms).toISOString() });

for (const [site, lead] of RUN_READS) {
  test(`a queued reading ${site} is read again every five seconds and nothing proceeds on it`, () => temporary(async (parent) => {
    const f = await publicationFixture(parent);
    // After a wait that had a statuses check before it, the check is made again and the run read
    // once more: one more reading than the first read, which has nothing before it, needs.
    const after = Array(lead.length === 2 ? 2 : 3).fill('in_progress');
    const readings = [...lead, 'queued', 'queued', ...after];
    const seen = scriptRun(f, readings);
    assert.equal((await publishResult(f.options, f.dependencies)).state, 'published');
    assert.deepEqual(seen.map((read) => read.status), readings);
    assert.deepEqual(f.sleeps, [QUEUED_PAUSE_MS, QUEUED_PAUSE_MS]);
    assert.deepEqual(seen.notes, [WAIT_NOTE]);
    // Between the first queued reading and the in_progress readings that follow the wait, nothing
    // was written and nothing was sent.
    const held = seen.slice(lead.length, lead.length + 3).map(({ posts, intent }) => ({ posts, intent }));
    const before = { posts: lead.length === 2 ? 1 : 0, intent: lead.length === 2 };
    assert.deepEqual(held, [before, before, before]);
    // The one status follows an in_progress reading, and is the only thing sent after it.
    assert.deepEqual({ status: seen.at(-1).status, posts: seen.at(-1).posts }, { status: 'in_progress', posts: 1 });
    assert.equal(f.blobPosts().length, 1); assert.equal(f.statusPosts().length, 1);
    assert.ok(f.statusPosts()[0].at >= seen.at(-1).at);
    assert.equal(await exists(evidence(f, 'status-recheck-1.json')), lead.length === 2);
    await assertSingleUntouchedIntent(f);
  }));
}

// With runners short the run reads queued for the whole of a request's life while its GPU job waits
// for this very publication (21 December 2026).
test('a run that reads queued at every reading is published without a wait while its GPU job is in progress', () => temporary(async (parent) => {
  const f = await publicationFixture(parent); const seen = scriptRun(f, ['queued'], () => {}, () => 'in_progress');
  assert.equal((await publishResult(f.options, f.dependencies)).state, 'published');
  assert.ok(seen.length === 3 && seen.every((read) => read.status === 'queued'));
  assert.deepEqual({ sleeps: f.sleeps, notes: seen.notes, jobs: seen.jobs }, { sleeps: [], notes: [], jobs: 3 });
  assert.equal(f.blobPosts().length, 1); assert.equal(f.statusPosts().length, 1);
  await assertSingleUntouchedIntent(f);
}));

for (const [site, lead] of RUN_READS) {
  test(`a queued run whose GPU job has ended, ${site}, is refused at once and no status is sent`, async () => {
    for (const [entry, ending] of [
      [{ status: 'completed', conclusion: 'failure' }, 'The GPU job of the assigned attempt is no longer active'],
      [{ status: 'completed', conclusion: 'cancelled' }, 'The GPU job of the assigned attempt is no longer active'],
      [{ status: 'in_progress', run_attempt: 3 }, 'The GPU job differs from the assigned attempt'],
      [{ status: 'in_progress', head_sha: '9'.repeat(40) }, 'The GPU job differs from the assigned attempt'],
    ]) await temporary(async (parent) => {
      const f = await publicationFixture(parent); const seen = scriptRun(f, [...lead, 'queued'], () => {}, (asked, reading) => (reading === 'queued' ? entry : 'in_progress'));
      assert.equal(await refusalOf(f), `Error: ${ending}`);
      // A verdict on what was read is not a failed read: it is not asked for again, and nothing is waited for.
      assert.deepEqual({ jobs: seen.jobs, sleeps: f.sleeps, notes: seen.notes }, { jobs: lead.length + 1, sleeps: [], notes: [] });
      assert.equal(f.statusPosts().length, 0); assert.equal(await exists(evidence(f, 'published.json')), false);
    });
  });
  // The run goes on without it: other jobs are still running, and the run reads in progress.
  test(`a run in progress whose GPU job has ended, ${site}, is refused at once and no status is sent`, () => temporary(async (parent) => {
    const f = await publicationFixture(parent);
    const seen = scriptRun(f, ['in_progress'], () => {}, (asked) => (asked > lead.length ? { status: 'completed', conclusion: 'failure' } : 'in_progress'));
    assert.equal(await refusalOf(f), 'Error: The GPU job of the assigned attempt is no longer active');
    assert.deepEqual({ jobs: seen.jobs, sleeps: f.sleeps }, { jobs: lead.length + 1, sleeps: [] });
    assert.equal(f.statusPosts().length, 0); assert.equal(f.blobPosts().length, lead.length === 2 ? 1 : 0);
    assert.equal(await exists(evidence(f, 'published.json')), false);
  }));
}

test('the GPU job read that fails once before the status is sent is read again, and publication goes on', () => temporary(async (parent) => {
  const f = await publicationFixture(parent);
  const seen = scriptRun(f, ['in_progress', 'in_progress', 'queued'], () => {}, (asked) => { if (asked === 3) throw new Error('GitHub command timed out'); return 'in_progress'; });
  assert.equal((await publishResult(f.options, f.dependencies)).state, 'published');
  assert.deepEqual({ jobs: seen.jobs, sleeps: f.sleeps }, { jobs: 4, sleeps: [15_000] });
  assert.equal(f.statusPosts().length, 1);
}));

for (const [site, lead, ending] of [
  [RUN_READS[0][0], RUN_READS[0][1], 'Request expired while the GPU job was not in progress; publication was not prepared'],
  [RUN_READS[1][0], RUN_READS[1][1], 'Request expired while the GPU job was not in progress; success was not published'],
  [RUN_READS[2][0], RUN_READS[2][1], 'Request expired while the GPU job was not in progress after blob upload; success was not published'],
]) {
  test(`a run still queued at the request's expiry ${site} ends publication with no status sent`, () => temporary(async (parent) => {
    const f = await publicationFixture(parent); const seen = scriptRun(f, [...lead, 'queued']);
    assert.equal(await refusalOf(f), `Error: ${ending}`);
    assert.equal(f.github.clock.ms, f.expiresMs);
    assert.ok(f.sleeps.length > 100 && f.sleeps.every((ms) => ms > 0 && ms <= QUEUED_PAUSE_MS));
    assert.ok(seen.slice(lead.length).every((read) => read.status === 'queued'));
    assert.deepEqual(seen.notes, [WAIT_NOTE]);
    assert.equal(f.statusPosts().length, 0); assert.equal(f.blobPosts().length, lead.length === 2 ? 1 : 0);
    for (const post of f.posts) assert.ok(post.at < f.expiresMs);
    assert.equal(f.github.held.length, 0);
    assert.equal(await exists(evidence(f, 'published.json')), false);
    assert.equal(await exists(evidence(f, 'publication-intent.json')), lead.length === 2);
    if (lead.length === 2) await assertSingleUntouchedIntent(f); else assert.equal(await exists(f.nonces), false);
  }));
}

// The wait is built to make its last read exactly at expiry. An in_progress reading there must
// start nothing: each point's own expiry check, which is older than the wait, is what stops it.
for (const [site, lead, ending] of [
  [RUN_READS[0][0], RUN_READS[0][1], 'Request expired before publication preparation'],
  [RUN_READS[1][0], RUN_READS[1][1], 'Request expired before publication'],
  [RUN_READS[2][0], RUN_READS[2][1], 'Request expired after blob upload; success was not published'],
]) {
  test(`a run that reads queued until the request's expiry and in_progress exactly then, ${site}, starts nothing`, () => temporary(async (parent) => {
    const f = await publicationFixture(parent);
    const seen = scriptRun(f, [...lead, (ms) => (ms < f.expiresMs ? 'queued' : 'in_progress')]);
    assert.equal(await refusalOf(f), `Error: ${ending}`);
    assert.equal(f.github.clock.ms, f.expiresMs);
    assert.deepEqual({ status: seen.at(-1).status, at: seen.at(-1).at }, { status: 'in_progress', at: f.expiresMs });
    assert.equal(f.statusPosts().length, 0); assert.equal(f.blobPosts().length, lead.length === 2 ? 1 : 0);
    for (const post of f.posts) assert.ok(post.at < f.expiresMs);
    assert.equal(f.github.held.length, 0);
    assert.equal(await exists(evidence(f, 'published.json')), false);
    assert.equal(await exists(evidence(f, 'publication-intent.json')), lead.length === 2);
    if (lead.length === 2) await assertSingleUntouchedIntent(f); else assert.equal(await exists(f.nonces), false);
  }));
}

test('an attempt that goes inactive after the intent, even behind a queued reading, is refused and no status is sent', () => temporary(async (parent) => {
  const f = await publicationFixture(parent); const seen = scriptRun(f, ['in_progress', 'in_progress', 'queued', 'completed']);
  assert.equal(await refusalOf(f), 'Error: Wrong or inactive CI attempt');
  assert.deepEqual(seen.map((read) => read.status), ['in_progress', 'in_progress', 'queued', 'completed']);
  assert.deepEqual(f.sleeps, [QUEUED_PAUSE_MS]);
  assert.equal(f.blobPosts().length, 1); assert.equal(f.statusPosts().length, 0); assert.equal(f.github.held.length, 0);
  assert.equal(await exists(evidence(f, 'published.json')), false);
  await assertSingleUntouchedIntent(f);
}));

const NEVER_POSTPONED = [...['completed', 'cancelled', 'waiting', 'pending', 'requested', undefined].map((status) => ({ status })),
  { status: 'queued', id: 999 }, { status: 'queued', run_attempt: 3 }, { status: 'queued', repository: { id: 999 } },
  { status: 'queued', event: 'workflow_dispatch' }, { status: 'queued', path: '.github/workflows/other.yml' }];
for (const [site, lead] of RUN_READS) {
  test(`the run read ${site} postpones nothing but a queued reading of the admitted attempt`, async () => {
    for (const reading of NEVER_POSTPONED) for (const earlier of [[], ['queued']]) {
      await temporary(async (parent) => {
        const f = await publicationFixture(parent); const seen = scriptRun(f, [...lead, ...earlier, reading]);
        assert.equal(await refusalOf(f), 'Error: Wrong or inactive CI attempt', JSON.stringify(reading));
        assert.equal(seen.length, lead.length + earlier.length + 1);
        assert.deepEqual(f.sleeps, earlier.map(() => QUEUED_PAUSE_MS));
        assert.equal(f.statusPosts().length, 0); assert.equal(await exists(evidence(f, 'published.json')), false);
      });
    }
  });
}

test('metadata authenticates a queued reading only when asked to, and asks everything else of it', () => {
  const f = fixture(); const queued = { ...f.run, status: 'queued' };
  authenticateMetadata({ ...f, run: queued, queued: true });
  assert.throws(() => authenticateMetadata({ ...f, run: queued }), /^Error: Wrong or inactive CI attempt$/u);
  // Only the boolean true asks it: anything else that is merely truthy does not.
  for (const option of [false, undefined, null, 'true', 1, {}, []]) {
    assert.throws(() => authenticateMetadata({ ...f, run: queued, queued: option }), /^Error: Wrong or inactive CI attempt$/u);
    authenticateMetadata({ ...f, queued: option });
  }
  assert.throws(() => authenticateMetadata({ ...f, queued: true }), /^Error: Wrong or inactive CI attempt$/u);
  for (const status of ['completed', 'cancelled', 'waiting', 'pending', 'requested', undefined, 'QUEUED']) {
    assert.throws(() => authenticateMetadata({ ...f, run: { ...f.run, status }, queued: true }), /^Error: Wrong or inactive CI attempt$/u);
  }
  for (const change of [{ id: 999 }, { run_attempt: 3 }, { repository: { id: 999 } }, { event: 'workflow_dispatch' }, { path: '.github/workflows/other.yml' }]) {
    assert.throws(() => authenticateMetadata({ ...f, run: { ...queued, ...change }, queued: true }), /^Error: Wrong or inactive CI attempt$/u);
  }
  assert.throws(() => authenticateMetadata({ ...f, run: queued, queued: true, user: { ...f.user, id: 777 } }), /operator/u);
  assert.throws(() => authenticateMetadata({ ...f, run: queued, queued: true, admitted: { ...f.admitted, attempt: '3' } }), /admitted job/u);
});

test('a queued wait before the request is validated cannot outlast the longest lifetime a request may have', () => temporary(async (parent) => {
  const f = await publicationFixture(parent);
  await writeFile(join(f.options.requestDir, 'request.json'), encode({ ...f.f.request, expiresAt: '2099-01-01T00:00:00.000Z' }));
  scriptRun(f, ['queued']);
  assert.equal(await refusalOf(f), 'Error: Request expired while the GPU job was not in progress; publication was not prepared');
  // The publisher's bound is the waiter's limit on a request's life.
  assert.equal(f.github.clock.ms, f.f.nowMs + LONGEST_REQUEST_MS);
  assert.equal(f.posts.length, 0); assert.equal(await exists(f.nonces), false);
}));

test('a queued reading before an identical re-send of an uncertain status is read again, then the re-send follows', () => temporary(async (parent) => {
  const f = await publicationFixture(parent, { status: [lostBeforeGitHub(STATUS_POST_TIMEOUT_MS)] });
  const readings = ['in_progress', 'in_progress', 'in_progress', 'queued', 'in_progress', 'in_progress'];
  const seen = scriptRun(f, readings);
  assert.equal((await publishResult(f.options, f.dependencies)).state, 'published');
  assert.deepEqual(seen.map((read) => read.status), readings);
  assert.equal(f.statusPosts().length, 2); assert.deepEqual(f.statusPosts()[1].body, f.statusPosts()[0].body);
  assert.deepEqual(f.sleeps, [15_000, QUEUED_PAUSE_MS]);
  assert.deepEqual([seen[3].posts, seen[4].posts, seen[5].posts], [2, 2, 2]);
  assert.equal(parseJson(await readFile(evidence(f, 'status-recheck-1.json'))).verdict, 'absent');
  await assertSingleUntouchedIntent(f);
}));

test('a run still queued at expiry before a re-send says the status was not confirmed and sends nothing more', () => temporary(async (parent) => {
  const f = await publicationFixture(parent, { status: [lostBeforeGitHub(STATUS_POST_TIMEOUT_MS)] });
  scriptRun(f, ['in_progress', 'in_progress', 'in_progress', 'queued']);
  assert.equal(await refusalOf(f), 'Error: Request expired while the GPU job was not in progress; this publication\'s status was not confirmed and it was not sent again');
  assert.equal(f.statusPosts().length, 1); assert.equal(f.github.held.length, 0); assert.equal(f.github.clock.ms, f.expiresMs);
  assert.equal(await exists(evidence(f, 'published.json')), false);
  await assertSingleUntouchedIntent(f);
}));

// What was known of GitHub's statuses before a wait is as old as the wait. After one, they are
// read again before the intent is written and before any status is sent.
test('a status that takes the request\'s context during a queued wait before the intent stops publication with no intent', () => temporary(async (parent) => {
  const f = await publicationFixture(parent);
  const seen = scriptRun(f, ['in_progress', 'queued', 'in_progress'], (read) => { if (read === 2) f.github.hold(foreignStatus(f)); });
  assert.equal(await refusalOf(f), 'Error: This request already has a published status; inspect it instead of retrying');
  assert.deepEqual(seen.map((read) => read.status), ['in_progress', 'queued', 'in_progress']);
  assert.equal(f.posts.length, 0);
  assert.equal(await exists(evidence(f, 'publication-intent.json')), false); assert.equal(await exists(f.nonces), false);
}));

test('a status that takes the context during a queued wait before the first send stops publication with nothing sent', () => temporary(async (parent) => {
  const f = await publicationFixture(parent);
  const seen = scriptRun(f, ['in_progress', 'in_progress', 'queued', 'in_progress'], (read) => { if (read === 3) f.github.hold(foreignStatus(f)); });
  assert.equal(await refusalOf(f), 'Error: Another status holds this request\'s context; inspect it on GitHub, do not retry');
  assert.deepEqual(seen.map((read) => read.status), ['in_progress', 'in_progress', 'queued', 'in_progress']);
  assert.equal(f.blobPosts().length, 1); assert.equal(f.statusPosts().length, 0);
  assert.equal(parseJson(await readFile(evidence(f, 'status-recheck-1.json'))).verdict, 'another-status');
  assert.equal(await exists(evidence(f, 'published.json')), false);
  await assertSingleUntouchedIntent(f);
}));

test('a status of the very shape this publication would send, found before its first send, is never counted as its own', () => temporary(async (parent) => {
  const f = await publicationFixture(parent); let twin;
  const seen = scriptRun(f, ['in_progress', 'in_progress', 'queued', 'in_progress'], async (read) => {
    if (read !== 3) return;
    const bundle = await readFile(evidence(f, 'bundle.json'));
    const sha = createHash('sha1').update(`blob ${bundle.length}\0`).update(bundle).digest('hex');
    twin = { id: 801, state: 'success', context: f.f.request.statusContext, creator: f.f.user, description: `sha256:${sha256(bundle)}`,
      target_url: `https://api.github.com/repos/${REPOSITORY}/git/blobs/${sha}`, created_at: new Date(f.github.clock.ms).toISOString() };
    f.github.hold(twin);
  });
  assert.equal(await refusalOf(f), 'Error: Another status holds this request\'s context; inspect it on GitHub, do not retry');
  assert.equal(seen.length, 4); assert.equal(f.statusPosts().length, 0);
  assert.equal(await exists(evidence(f, 'published.json')), false);
}));

test('a status GitHub took from an uncertain send and lists only during a queued wait is found after it and not sent twice', () => temporary(async (parent) => {
  let f, taken;
  // GitHub takes the status, answers nothing, and does not list it yet.
  const takenButUnlisted = (body, github) => { taken = { ...body, id: 900, creator: f.f.user, created_at: new Date(github.clock.ms).toISOString() };
    github.clock.ms += STATUS_POST_TIMEOUT_MS; timedOut(); };
  f = await publicationFixture(parent, { status: [takenButUnlisted] });
  const seen = scriptRun(f, ['in_progress', 'in_progress', 'in_progress', 'queued', 'in_progress'], (read) => { if (read === 4) f.github.hold(taken); });
  const result = await publishResult(f.options, f.dependencies);
  assert.equal(result.state, 'published'); assert.equal(result.statusId, 900);
  assert.deepEqual(seen.map((read) => read.status), ['in_progress', 'in_progress', 'in_progress', 'queued', 'in_progress']);
  assert.equal(f.statusPosts().length, 1); assert.deepEqual(f.sleeps, [15_000, QUEUED_PAUSE_MS]);
  assert.equal(parseJson(await readFile(evidence(f, 'status-read-1.json'))).verdict, 'absent');
  assert.equal(parseJson(await readFile(evidence(f, 'status-recheck-1.json'))).verdict, 'this-publication');
  assert.equal(parseJson(await readFile(evidence(f, 'published.json'))).statusId, 900);
  await assertSingleUntouchedIntent(f);
}));

test('a status that takes the context during a queued wait before a re-send stops publication with no re-send', () => temporary(async (parent) => {
  const f = await publicationFixture(parent, { status: [lostBeforeGitHub(STATUS_POST_TIMEOUT_MS)] });
  scriptRun(f, ['in_progress', 'in_progress', 'in_progress', 'queued', 'in_progress'], (read) => { if (read === 4) f.github.hold(foreignStatus(f)); });
  assert.equal(await refusalOf(f), 'Error: Another status holds this request\'s context; inspect it on GitHub, do not retry');
  assert.equal(f.statusPosts().length, 1);
  assert.equal(parseJson(await readFile(evidence(f, 'status-recheck-1.json'))).verdict, 'another-status');
  assert.equal(await exists(evidence(f, 'published.json')), false);
  await assertSingleUntouchedIntent(f);
}));

test('statuses that cannot be read after a queued wait end publication before anything more is sent', () => temporary(async (parent) => {
  // After an uncertain send the three failed reads carry the publisher's own wording; before the
  // first send nothing is uncertain and the read's own failure is reported.
  for (const [uncertain, ending] of [[false, 'Error: GitHub command timed out'],
    [true, 'Error: Status POST was uncertain and GitHub\'s statuses could not be read; inspect GitHub before any retry']]) {
    const f = await publicationFixture(await mkdtemp(join(parent, 'case-')), { status: uncertain ? [lostBeforeGitHub(STATUS_POST_TIMEOUT_MS)] : [] });
    const lead = uncertain ? ['in_progress', 'in_progress', 'in_progress'] : ['in_progress', 'in_progress'];
    const statuses = f.dependencies.api.get; let broken = false;
    f.dependencies.api.get = async (path) => { if (broken && path.includes('/statuses?')) { f.github.clock.ms += READ_TIMEOUT_MS; timedOut(); } return statuses(path); };
    scriptRun(f, [...lead, 'queued', 'in_progress'], (read) => { if (read === lead.length + 1) broken = true; });
    assert.equal(await refusalOf(f), ending);
    assert.equal(f.statusPosts().length, uncertain ? 1 : 0);
    assert.equal(await exists(evidence(f, 'published.json')), false);
  }
}));

// The upload of the evidence can take minutes. What was known of GitHub's statuses is as old as it, whether or not
// the run made anybody wait, so before the first send they are read again in any case.
for (const [name, own] of [['another status', false], ['a status of the very shape this publication would send', true]]) {
  test(`${name} that appears during the upload of the evidence stops publication with nothing sent, without any wait`, () => temporary(async (parent) => {
    let f;
    f = await publicationFixture(parent, { blob: [(body, github) => {
      const answer = blobResponse(body), bytes = Buffer.from(body.content, 'base64');
      github.hold(own ? { ...foreignStatus(f), state: 'success', description: `sha256:${sha256(bytes)}`, target_url: answer.url } : foreignStatus(f));
      return answer;
    }] });
    const seen = scriptRun(f, ['in_progress']);
    assert.equal(await refusalOf(f), 'Error: Another status holds this request\'s context; inspect it on GitHub, do not retry');
    assert.equal(f.blobPosts().length, 1); assert.equal(f.statusPosts().length, 0);
    assert.deepEqual({ sleeps: f.sleeps, notes: seen.notes }, { sleeps: [], notes: [] });
    const kept = parseJson(await readFile(evidence(f, 'status-before-send.json')));
    assert.deepEqual([kept.beforeSend, kept.verdict, kept.status.id], [1, 'another-status', 800]);
    assert.equal(await exists(evidence(f, 'published.json')), false);
    await assertSingleUntouchedIntent(f);
  }));
}

test('before the first send the statuses are read once more and the run after them, and the reading is kept', () => temporary(async (parent) => {
  const f = await publicationFixture(parent); const order = []; const get = f.dependencies.api.get;
  f.dependencies.api.get = async (path) => {
    if (f.posts.length > 0 && path.includes('/statuses?')) order.push('statuses');
    if (f.posts.length > 0 && path.endsWith('/actions/runs/12345')) order.push('run');
    return get(path);
  };
  assert.equal(await refusalOf(f), 'published');
  assert.deepEqual(order, ['statuses', 'run']); assert.equal(f.statusPosts().length, 1);
  assert.deepEqual(parseJson(await readFile(evidence(f, 'status-before-send.json'))),
    { schemaVersion: 1, beforeSend: 1, readAt: new Date(f.github.clock.ms).toISOString(), verdict: 'absent', status: null });
}));

test('statuses that cannot be read before the first send are read three times, and then nothing is sent', async () => {
  for (const [failures, ending, sleeps] of [[2, 'published', [15_000, 30_000]], [3, 'Error: GitHub command timed out', [15_000, 30_000]]]) await temporary(async (parent) => {
    const f = await publicationFixture(parent, { readFaults: { statusesBefore: failures } });
    assert.equal(await refusalOf(f), ending);
    assert.equal(f.statusPosts().length, failures === 2 ? 1 : 0); assert.deepEqual(f.sleeps, sleeps);
    await assertSingleUntouchedIntent(f);
  });
});

// More than one wait. After every wait the statuses are read again and the run after them, until
// a run read needs no wait: these traces wait twice, and what matters happens during the second.
const recheck = async (f, n) => parseJson(await readFile(evidence(f, `status-recheck-${n}.json`)));

test('a status that appears during a second wait before the intent still stops publication with no intent', () => temporary(async (parent) => {
  const f = await publicationFixture(parent);
  const readings = ['in_progress', 'queued', 'in_progress', 'queued', 'in_progress'];
  const seen = scriptRun(f, readings, (read) => { if (read === 4) f.github.hold(foreignStatus(f)); });
  assert.equal(await refusalOf(f), 'Error: This request already has a published status; inspect it instead of retrying');
  assert.deepEqual(seen.map((read) => read.status), readings);
  assert.deepEqual(seen.notes, [WAIT_NOTE, WAIT_NOTE]);
  assert.equal(f.posts.length, 0);
  assert.equal(await exists(evidence(f, 'publication-intent.json')), false); assert.equal(await exists(f.nonces), false);
}));

test('a status that appears during a second wait before the first send still stops it, and both reads are kept', () => temporary(async (parent) => {
  const f = await publicationFixture(parent);
  const readings = ['in_progress', 'in_progress', 'queued', 'in_progress', 'queued', 'in_progress'];
  const seen = scriptRun(f, readings, (read) => { if (read === 5) f.github.hold(foreignStatus(f)); });
  assert.equal(await refusalOf(f), 'Error: Another status holds this request\'s context; inspect it on GitHub, do not retry');
  assert.deepEqual(seen.map((read) => read.status), readings);
  assert.deepEqual(seen.notes, [WAIT_NOTE, WAIT_NOTE]);
  assert.equal(f.statusPosts().length, 0);
  const first = await recheck(f, 1), second = await recheck(f, 2);
  assert.deepEqual({ verdict: first.verdict, beforeSend: first.beforeSend, status: first.status }, { verdict: 'absent', beforeSend: 1, status: null });
  assert.deepEqual({ verdict: second.verdict, beforeSend: second.beforeSend, id: second.status.id, read: typeof second.readAt },
    { verdict: 'another-status', beforeSend: 1, id: 800, read: 'string' });
  await assertSingleUntouchedIntent(f);
}));

test('a status GitHub lists only during a second wait before a re-send is found after it and not sent twice', () => temporary(async (parent) => {
  let f, taken;
  const takenButUnlisted = (body, github) => { taken = { ...body, id: 900, creator: f.f.user, created_at: new Date(github.clock.ms).toISOString() };
    github.clock.ms += STATUS_POST_TIMEOUT_MS; timedOut(); };
  f = await publicationFixture(parent, { status: [takenButUnlisted] });
  const readings = ['in_progress', 'in_progress', 'in_progress', 'queued', 'in_progress', 'queued', 'in_progress'];
  const seen = scriptRun(f, readings, (read) => { if (read === 6) f.github.hold(taken); });
  assert.equal(await refusalOf(f), 'published');
  assert.deepEqual(seen.map((read) => read.status), readings);
  assert.equal(f.statusPosts().length, 1);
  assert.deepEqual([(await recheck(f, 1)).verdict, (await recheck(f, 2)).verdict, (await recheck(f, 2)).beforeSend], ['absent', 'this-publication', 2]);
  assert.equal(parseJson(await readFile(evidence(f, 'published.json'))).statusId, 900);
  await assertSingleUntouchedIntent(f);
}));

test('a status that holds the request\'s context before the publisher starts stops it before the intent, with no wait at all', () => temporary(async (parent) => {
  const f = await publicationFixture(parent); f.github.hold(foreignStatus(f));
  assert.equal(await refusalOf(f), 'Error: This request already has a published status; inspect it instead of retrying');
  assert.deepEqual(f.sleeps, []); assert.equal(f.posts.length, 0);
  assert.equal(await exists(evidence(f, 'publication-intent.json')), false); assert.equal(await exists(f.nonces), false);
}));

test('before the intent the run is read after the statuses, also after a wait', () => temporary(async (parent) => {
  const f = await publicationFixture(parent); const order = [];
  scriptRun(f, ['in_progress', 'queued', 'in_progress']); const get = f.dependencies.api.get;
  f.dependencies.api.get = async (path) => {
    if (!(await exists(evidence(f, 'publication-intent.json')))) {
      if (path.includes('/statuses?')) order.push('statuses'); else if (path.endsWith('/actions/runs/12345')) order.push('run');
    }
    return get(path);
  };
  assert.equal(await refusalOf(f), 'published');
  // The first read; the check and the run, which waits; the check again and the run again.
  assert.deepEqual(order, ['run', 'statuses', 'run', 'run', 'statuses', 'run']);
}));

test('a statuses read that fails once after a wait is read again, and publication goes on', () => temporary(async (parent) => {
  const f = await publicationFixture(parent); const statuses = f.dependencies.api.get; let failures = 0;
  f.dependencies.api.get = async (path) => { if (failures > 0 && path.includes('/statuses?')) { failures--; f.github.clock.ms += READ_TIMEOUT_MS; timedOut(); } return statuses(path); };
  scriptRun(f, ['in_progress', 'in_progress', 'queued', 'in_progress', 'in_progress'], (read) => { if (read === 3) failures = 1; });
  assert.equal(await refusalOf(f), 'published');
  assert.deepEqual(f.sleeps, [QUEUED_PAUSE_MS, 15_000]); assert.equal(f.statusPosts().length, 1);
}));

test('a run that reads queued and in_progress by turns for ever before the first send ends at expiry with nothing sent', () => temporary(async (parent) => {
  const f = await publicationFixture(parent, { callCap: 1_000 }); let turn = 0;
  const seen = scriptRun(f, ['in_progress', 'in_progress', () => (turn++ % 2 === 0 ? 'queued' : 'in_progress')]);
  assert.equal(await refusalOf(f), 'Error: Request expired while the GPU job was not in progress after blob upload; success was not published');
  assert.equal(f.github.clock.ms, f.expiresMs);
  assert.equal(f.statusPosts().length, 0); assert.equal(f.blobPosts().length, 1);
  // One pause, one note and one kept statuses read for each wait; never two reads without a pause.
  const waits = seen.notes.length;
  assert.ok(waits > 100 && waits === f.sleeps.length);
  assert.equal((await recheck(f, waits)).verdict, 'absent');
  assert.equal(await exists(evidence(f, `status-recheck-${waits + 1}.json`)), false);
  await assertSingleUntouchedIntent(f);
}));

test('a note that cannot be given to the operator does not end a publication', () => temporary(async (parent) => {
  const f = await publicationFixture(parent);
  scriptRun(f, ['in_progress', 'in_progress', 'queued', 'in_progress', 'in_progress']);
  f.dependencies.note = () => { throw new Error('write EPIPE'); };
  assert.equal(await refusalOf(f), 'published');
  assert.equal(f.statusPosts().length, 1);
}));

// The real default, in a process of its own: the first run reading is queued, and the pause that
// would follow ends the script. Nothing is injected for the note.
async function publisherChild(parent, stdio) {
  const f = await publicationFixture(parent);
  const script = `import { publishResult } from ${JSON.stringify(new URL('./publish-result.mjs', import.meta.url).href)};
    const d = JSON.parse(process.env.GATE_TEST_FIXTURE);
    const api = { get: async (path) => (path === '/user' ? d.user : path.endsWith('/actions/runs/12345') ? { ...d.run, status: 'queued' } : path.includes('/jobs?') ? { jobs: [] } : d.repository) };
    await publishResult(d.options, { api, now: () => d.nowMs, sleep: async () => { throw new Error('stop after the note'); } })
      .catch((error) => { process.stdout.write('refused: ' + error.message); });`;
  const env = { ...process.env, GATE_TEST_FIXTURE: JSON.stringify({ options: f.options, user: f.f.user, repository: f.f.repository, run: f.f.run, nowMs: f.f.nowMs }) };
  return { args: ['--input-type=module', '-e', script], options: { env, stdio, timeout: 30_000 } };
}

test('with no note injected, the operator is told of a wait in one line on standard error and nothing else is printed', () => temporary(async (parent) => {
  const { args, options } = await publisherChild(parent, ['ignore', 'pipe', 'pipe']);
  const run = spawnSync(process.execPath, args, { ...options, encoding: 'utf8' });
  assert.deepEqual({ status: run.status, stdout: run.stdout, stderr: run.stderr }, { status: 0, stdout: 'refused: stop after the note', stderr: `${WAIT_NOTE}\n` });
}));

test('with standard error closed, telling the operator of a wait does not end the publisher', () => temporary(async (parent) => {
  const { args, options } = await publisherChild(parent, ['ignore', 'pipe', 'pipe']);
  const child = spawn(process.execPath, args, options); child.stderr.destroy();
  let stdout = ''; child.stdout.on('data', (chunk) => { if (stdout.length < 10_000) stdout += chunk; });
  const status = await new Promise((done) => { child.on('close', done); });
  assert.deepEqual({ status, stdout }, { status: 0, stdout: 'refused: stop after the note' });
}));
