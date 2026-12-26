import { createHash, randomBytes } from 'node:crypto';
import { execFile as execFileCallback } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { parseJson, sha256, verifyReceipt } from './verify-receipt.mjs';

const execFile = promisify(execFileCallback);
const HERE = dirname(fileURLToPath(import.meta.url));
export const REPOSITORY = 'codemaker66/omnitwin';
const API = 'https://api.github.com';
const MAX_BYTES = 20 * 1024 * 1024;
const REQUEST_KEYS = ['schemaVersion', 'repository', 'repositoryId', 'operator', 'sourceCommit',
  'sourceTree', 'runId', 'runAttempt', 'runNonce', 'issuedAt', 'expiresAt', 'statusContext',
  'trustedSha256', 'verifierSha256', 'profileSha256'];
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = (value, expected) => assert(object(value)
  && Object.keys(value).sort().join('\0') === [...expected].sort().join('\0'), 'Unexpected object fields');
const digest = (value, width = 64) => typeof value === 'string' && new RegExp(`^[0-9a-f]{${width}}$`, 'u').test(value);
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const decimal = (value) => typeof value === 'string' && /^[1-9][0-9]{0,19}$/u.test(value);
const encode = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const canonical = (value) => Array.isArray(value) ? `[${value.map(canonical).join(',')}]`
  : object(value) ? `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
    : JSON.stringify(value);
const same = (a, b, message) => assert(canonical(a) === canonical(b), message);
const instant = (value) => {
  assert(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value), 'Invalid request timestamp');
  const parsed = Date.parse(value);
  assert(Number.isFinite(parsed) && new Date(parsed).toISOString() === value, 'Invalid request timestamp');
  return parsed;
};

export function contextFromEnvironment(env) {
  assert(env.GITHUB_REPOSITORY === REPOSITORY, 'Unexpected repository');
  assert(decimal(env.GITHUB_RUN_ID) && decimal(env.GITHUB_RUN_ATTEMPT), 'Run ID and attempt are required');
  assert(digest(env.GITHUB_SHA, 40), 'Exact GITHUB_SHA is required');
  return { runId: env.GITHUB_RUN_ID, runAttempt: env.GITHUB_RUN_ATTEMPT, commitSha: env.GITHUB_SHA };
}

export function validateProfile(profile) {
  keys(profile, ['schemaVersion', 'id', 'renderer', 'runtime']);
  assert(profile.schemaVersion === 1 && typeof profile.id === 'string'
    && /^[a-z0-9][a-z0-9-]{0,63}$/u.test(profile.id), 'Invalid worker profile');
  assert(typeof profile.renderer === 'string' && profile.renderer.length < 513
    && /nvidia|radeon|\bamd\b|\bintel\b|apple/iu.test(profile.renderer)
    && !/swiftshader|llvmpipe|softpipe|software|\bwarp\b|microsoft basic|lavapipe/iu.test(profile.renderer), 'Invalid hardware profile');
  keys(profile.runtime, ['node', 'playwright', 'chromium', 'os', 'driver']);
  for (const field of ['node', 'playwright', 'chromium']) assert(typeof profile.runtime[field] === 'string'
    && /^[0-9]+\.[0-9]+\.[0-9]+(?:\.[0-9]+)?$/u.test(profile.runtime[field]), 'Invalid runtime version');
  for (const field of ['os', 'driver']) assert(typeof profile.runtime[field] === 'string'
    && /^[^\x00-\x1f]{1,512}$/u.test(profile.runtime[field]), 'Invalid runtime identity');
}

// The longest a request may live. The publisher bounds a wait by the same number, at a point
// where it cannot yet rely on the request's own expiry, so it is said once, here.
export const LONGEST_REQUEST_MS = 30 * 60_000;

// The largest file of a request that the publisher, and the reader of the artifact it is compared with, take. The trusted
// input holds a digest of every committed file, so it grows with the repository: it is held to this before anybody's
// graphics card is asked for, not after the run.
export const REQUEST_FILE_LIMIT = 2 * 1024 * 1024;

export function validateRequest({ request, trusted, requestBytes, expected = {} }) {
  keys(request, REQUEST_KEYS);
  keys(request.operator, ['id', 'login']);
  assert(request.schemaVersion === 1 && request.repository === REPOSITORY, 'Unexpected request repository/schema');
  assert(positive(request.repositoryId) && positive(request.operator.id)
    && request.operator.login === 'codemaker66', 'Invalid repository/operator identity');
  assert(decimal(request.runId) && decimal(request.runAttempt), 'Invalid run identity');
  assert(typeof request.runNonce === 'string' && /^[A-Za-z0-9_-]{32}$/u.test(request.runNonce), 'Invalid nonce');
  assert(digest(request.sourceCommit, 40) && digest(request.sourceTree, 40), 'Invalid source identity');
  for (const field of ['trustedSha256', 'verifierSha256', 'profileSha256']) assert(digest(request[field]), 'Invalid request digest');
  assert(request.statusContext === `venviewer-gpu/${request.runId}/${request.runAttempt}/${request.runNonce}`, 'Wrong status context');
  const start = instant(request.issuedAt), end = instant(request.expiresAt);
  assert(end > start && end - start <= LONGEST_REQUEST_MS, 'Invalid request lifetime');
  keys(trusted, ['schemaVersion', 'source', 'runNonce', 'renderer', 'runtime']);
  assert(trusted.schemaVersion === 1 && object(trusted.source), 'Invalid trusted input');
  assert(trusted.runNonce === request.runNonce && trusted.source.repository === REPOSITORY
    && trusted.source.commitSha === request.sourceCommit && trusted.source.treeSha === request.sourceTree, 'Trusted source/nonce mismatch');
  assert(sha256(encode(trusted)) === request.trustedSha256, 'Trusted input digest mismatch');
  if (requestBytes !== undefined) same(parseJson(requestBytes), request, 'Request bytes mismatch');
  for (const field of ['runId', 'runAttempt', 'repositoryId', 'verifierSha256', 'profileSha256']) {
    if (expected[field] !== undefined) same(request[field], expected[field], `Unexpected ${field}`);
  }
  if (expected.operatorId !== undefined) same(request.operator.id, expected.operatorId, 'Unexpected operator');
  if (expected.source !== undefined) same(trusted.source, expected.source, 'Independent source mismatch');
  return request;
}

export function makeRequest({ source, profile, profileBytes, verifierSha256, repository, context,
  nowMs = Date.now(), nonce = randomBytes(24).toString('base64url'), lifetimeMs = 25 * 60_000 }) {
  assert(repository.full_name === REPOSITORY && repository.private === false && positive(repository.id)
    && repository.owner?.type === 'User' && repository.owner.login === 'codemaker66'
    && positive(repository.owner.id), 'Repository must be the expected public personal repository');
  assert(source.commitSha === context.commitSha, 'Checkout does not match requested SHA');
  validateProfile(profile);
  const trusted = { schemaVersion: 1, source, runNonce: nonce, renderer: profile.renderer, runtime: profile.runtime };
  const request = { schemaVersion: 1, repository: REPOSITORY, repositoryId: repository.id,
    operator: { id: repository.owner.id, login: repository.owner.login }, sourceCommit: source.commitSha,
    sourceTree: source.treeSha, runId: context.runId, runAttempt: context.runAttempt, runNonce: nonce,
    issuedAt: new Date(nowMs).toISOString(), expiresAt: new Date(nowMs + lifetimeMs).toISOString(),
    statusContext: `venviewer-gpu/${context.runId}/${context.runAttempt}/${nonce}`,
    trustedSha256: sha256(encode(trusted)), verifierSha256, profileSha256: sha256(profileBytes) };
  validateRequest({ request, trusted });
  const requestBytes = encode(request), trustedBytes = encode(trusted);
  for (const [name, bytes] of [['request.json', requestBytes], ['trusted.json', trustedBytes]])
    assert(bytes.length <= REQUEST_FILE_LIMIT, `${name} would be ${bytes.length} bytes, and a request file of more than ${REQUEST_FILE_LIMIT} cannot be published: no GPU request is issued`);
  return { request, trusted, requestBytes, trustedBytes };
}

export function validateStatus(status, request, nowMs, { allowExpired = false } = {}) {
  assert(object(status) && positive(status.id), 'Invalid status');
  assert(status.context === request.statusContext, 'Wrong status context');
  assert(status.creator?.id === request.operator.id && status.creator?.login === request.operator.login
    && status.creator?.type === 'User', 'Status creator is not the trusted operator');
  const created = Date.parse(status.created_at);
  assert(Number.isFinite(created) && created >= Math.floor(instant(request.issuedAt) / 1000) * 1000
    && created <= instant(request.expiresAt) && created <= nowMs, 'Stale or future status');
  assert(allowExpired || nowMs <= instant(request.expiresAt), 'GPU request expired');
  assert(['pending', 'success', 'failure', 'error'].includes(status.state), 'Unknown status state');
  assert(!['failure', 'error'].includes(status.state), 'GPU worker reported failure');
  if (status.state === 'pending') return null;
  assert(typeof status.description === 'string' && /^sha256:[0-9a-f]{64}$/u.test(status.description), 'Missing evidence digest');
  const prefix = `${API}/repos/${REPOSITORY}/git/blobs/`;
  assert(typeof status.target_url === 'string' && status.target_url.startsWith(prefix)
    && digest(status.target_url.slice(prefix.length), 40), 'Untrusted evidence URL');
  return { blobSha: status.target_url.slice(prefix.length), bundleSha256: status.description.slice(7) };
}

export function verifyEvidenceBundle({ request, requestBytes, trusted, status, bundleBytes, nowMs = Date.now(), allowExpired = true }) {
  validateRequest({ request, trusted, requestBytes });
  const pointer = validateStatus(status, request, nowMs, { allowExpired });
  assert(pointer !== null, 'GPU evidence is still pending');
  assert(sha256(bundleBytes) === pointer.bundleSha256, 'Evidence bundle digest mismatch');
  const bundle = parseJson(bundleBytes, 'GPU evidence bundle');
  keys(bundle, ['schemaVersion', 'requestSha256', 'receipt', 'resultsBase64']);
  assert(bundle.schemaVersion === 1 && bundle.requestSha256 === sha256(requestBytes), 'Evidence request binding mismatch');
  assert(instant(bundle.receipt?.run?.startedAt) >= instant(request.issuedAt)
    && instant(bundle.receipt?.run?.endedAt) <= instant(request.expiresAt), 'Worker execution is outside the request lifetime');
  assert(typeof bundle.resultsBase64 === 'string' && bundle.resultsBase64.length <= MAX_BYTES
    && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(bundle.resultsBase64), 'Invalid report encoding');
  const resultsBytes = Buffer.from(bundle.resultsBase64, 'base64');
  assert(resultsBytes.toString('base64') === bundle.resultsBase64, 'Non-canonical report encoding');
  const verification = verifyReceipt({ trusted, receipt: bundle.receipt, resultsBytes });
  return { ...pointer, resultsBytes, receipt: bundle.receipt, verification };
}

// A read that GitHub did not answer: refused (403, 429), most often for its rate, failed on GitHub's
// side (5xx), redirected, timed out or cut off. A redirect is never followed, and it reaches the
// reader as a connection that failed. Such a read says nothing of what was asked, so a wait accepts
// nothing on it, ends nothing on it, and reads again within its own limit (T-972). Every other
// answer is a reading, and what is wrong with a reading ends the wait at once.
export class ReadFailed extends Error {}

export class GitHubReader {
  constructor(token, fetcher = fetch) { assert(typeof token === 'string' && token.length > 0, 'GitHub read token required'); this.token = token; this.fetcher = fetcher; }
  async get(path, raw = false) {
    assert(path.startsWith(`/repos/${REPOSITORY}/`) || path === `/repos/${REPOSITORY}`, 'Untrusted API path');
    const signal = AbortSignal.timeout(20_000);
    const unanswered = () => { throw new ReadFailed(`GitHub read failed (${signal.aborted ? 'timed out' : 'no answer'})`); };
    let response;
    try {
      response = await this.fetcher(`${API}${path}`, { method: 'GET', redirect: 'error',
        headers: { Authorization: `Bearer ${this.token}`, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28' }, signal });
    } catch { unanswered(); }
    if (response.status === 403 || response.status === 429 || response.status >= 500) throw new ReadFailed(`GitHub read failed (${response.status})`);
    assert(response.ok, `GitHub read failed (${response.status})`);
    const chunks = []; let size = 0;
    try {
      for await (const chunk of response.body) { size += chunk.length; if (size > MAX_BYTES) break; chunks.push(chunk); }
    } catch { unanswered(); }
    assert(size <= MAX_BYTES, 'GitHub response exceeds size limit');
    const bytes = Buffer.concat(chunks);
    return raw ? bytes : parseJson(bytes, 'GitHub response');
  }
}

// After a read that GitHub did not answer, any wait here pauses this long before it reads again:
// a refusal, which is most often for the rate, is not hurried.
const FAILED_READ_PAUSE_MS = 20_000;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const say = (line) => { process.stdout.write(`${line}\n`); };
// A line that cannot be written must not end a wait.
const tell = (note, line) => { try { note(line); } catch { /* the wait goes on */ } };

// Makes one read that everything else depends on again for as long as GitHub does not answer it,
// until `until`. The last failure is then the refusal. The job's log says once that it is waiting.
export async function answered(read, { until, now = Date.now, sleep = pause, note = say }) {
  for (let told = false; ; told = true) {
    try { return await read(); } catch (error) {
      if (!(error instanceof ReadFailed) || !(now() < until)) throw error;
      if (!told) tell(note, `${error.message}. Reading again until GitHub answers, at the latest until ${new Date(until).toISOString()}.`);
    }
    await sleep(Math.min(FAILED_READ_PAUSE_MS, Math.max(1, until - now())));
  }
}

export async function matchingStatus(api, request) {
  for (let page = 1; page <= 100; page++) {
    const statuses = await api.get(`/repos/${REPOSITORY}/commits/${request.sourceCommit}/statuses?per_page=100&page=${page}`);
    assert(Array.isArray(statuses) && statuses.length <= 100, 'Invalid status page');
    // GitHub returns newest first. Never fall back to an older success after a failure.
    const matching = statuses.find((status) => typeof status.context === 'string'
      && status.context.toLowerCase() === request.statusContext.toLowerCase());
    if (matching !== undefined) return matching;
    if (statuses.length < 100) return null;
  }
  throw new Error('Status pagination limit exceeded');
}

const gitEnvironment = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_NO_REPLACE_OBJECTS: '1' });
async function independentInputs(context) {
  const gitOptions = { env: gitEnvironment(), timeout: 15_000, maxBuffer: MAX_BYTES };
  const repo = (await execFile('git', ['-c', 'core.fsmonitor=false', 'rev-parse', '--show-toplevel'], gitOptions)).stdout.trim();
  const head = (await execFile('git', ['-c', 'core.fsmonitor=false', 'rev-parse', 'HEAD'], gitOptions)).stdout.trim();
  assert(head === context.commitSha, 'GITHUB_SHA does not match checkout HEAD');
  const { stdout } = await execFile(process.platform === 'win32' ? 'python' : 'python3',
    [resolve(HERE, 'source_manifest.py'), '--repo', repo, '--commit', head], { timeout: 75_000, maxBuffer: MAX_BYTES, env: gitEnvironment() });
  const source = parseJson(Buffer.from(stdout), 'independent source');
  const profileBytes = await readFile(resolve(HERE, 'worker-profile.json'));
  const profile = parseJson(profileBytes, 'worker profile'); validateProfile(profile);
  const verifierBytes = await readFile(resolve(HERE, 'verify-receipt.mjs'));
  for (const name of ['source_manifest.py', 'worker-profile.json', 'verify-receipt.mjs', 'hosted-gate.mjs']) {
    assert(source.sourceHashes[`.github/gpu/${name}`] === sha256(await readFile(resolve(HERE, name))), `Uncommitted gate input: ${name}`);
  }
  return { source, profile, profileBytes, verifierSha256: sha256(verifierBytes) };
}

async function assignedRun(api, request) {
  const run = await api.get(`/repos/${REPOSITORY}/actions/runs/${request.runId}`);
  assert(object(run) && String(run.id) === request.runId && String(run.run_attempt) === request.runAttempt
    && run.repository?.id === request.repositoryId, 'CI run is no longer the active assigned attempt');
  return run;
}

// The GPU job's name in ci.yml; a test holds the two together.
export const GPU_JOB_NAME = 'GPU performance (required)';
const NOT_STARTED = ['queued', 'waiting', 'pending', 'requested'];

// Whether the GPU job of a run that GitHub reports as queued is itself in progress (T-972).
// GitHub reports a whole run as queued for as long as any job of it waits for a runner, so when
// runners are short that reading says nothing of the GPU job: on 21 December 2026 five GPU jobs
// that were running gave up on it. The jobs of the assigned attempt settle it. Exactly one job of
// that attempt bears the name, and it must be of this run, this attempt and the run's own commit;
// a pull request's job carries the branch's commit there, not the merge commit the gate checked
// out, so it is compared with the run's. True only for a job in progress with no conclusion. A job
// not started yet, or not listed yet, is false: the caller waits. Everything else is refused, an
// ended job among it.
export async function gpuJobIsRunning(api, run) {
  const matches = [];
  for (let page = 1; ; page++) {
    assert(page <= 10, 'Job pagination limit exceeded');
    const listed = await api.get(`/repos/${REPOSITORY}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100&page=${page}`);
    assert(object(listed) && Array.isArray(listed.jobs) && listed.jobs.length <= 100, 'Invalid job page');
    matches.push(...listed.jobs.filter((job) => job?.name === GPU_JOB_NAME));
    if (listed.jobs.length < 100) break;
  }
  assert(matches.length <= 1, 'The assigned attempt lists more than one GPU job');
  const job = matches[0];
  if (job === undefined) return false;
  assert(String(job.run_id) === String(run.id) && String(job.run_attempt) === String(run.run_attempt)
    && digest(run.head_sha, 40) && job.head_sha === run.head_sha, 'The GPU job differs from the assigned attempt');
  if (job.status === 'in_progress' && job.conclusion === null) return true;
  assert(NOT_STARTED.includes(job.status) && job.conclusion === null, 'The GPU job of the assigned attempt is no longer active');
  return false;
}

// Reads the assigned attempt during the evidence wait. Any status but in_progress and queued ends
// the wait, and the refusal names the status that was read, so a job log tells it from a changed
// run or attempt. Only lower-case letters and underscores, at most 32 of them, are repeated in
// that message; any other value prints as unreadable.
async function liveRun(api, request) {
  const run = await assignedRun(api, request);
  const read = typeof run.status === 'string' && /^[a-z_]{1,32}$/u.test(run.status) ? run.status : 'unreadable';
  assert(run.status === 'in_progress' || run.status === 'queued', `CI run is no longer the active assigned attempt (status read: ${read})`);
  return run;
}
// Whether that reading shows the attempt running: in_progress, or queued while its GPU job is in progress.
const isRunning = async (api, run) => run.status === 'in_progress' || gpuJobIsRunning(api, run);

// How long preparation waits for its own job to read in progress before it issues a request.
// The run's own status cannot be waited on: it reads queued for as long as any job of it waits
// for a runner, 82 seconds in run 49126655113 (13 December 2026) and past the whole five minutes
// in run 50734643807 (21 December), whose GPU job was running all the while. So a queued run is
// settled by the GPU job itself, which is the job this step runs in: it reads in progress at
// once, and the window is left for GitHub to list it so. The window, the limit of the step that
// waits for evidence and two minutes for the rest must fit in the job's time limit, and a test
// holds that sum to the workflow.
export const PREPARATION_WINDOW_MS = 5 * 60_000;
const PREPARATION_POLL_MS = 5_000;
const WAITING_FOR_THE_JOB = `The CI run reads queued and this GPU job does not read in progress yet, so no GPU request is issued. Waiting up to ${PREPARATION_WINDOW_MS / 60_000} minutes for either.`;

const NEVER_RUNNING = 'Neither the CI run nor its GPU job read in progress within the preparation window';

export async function waitForRunStart({ api, assignment, now = Date.now, deadline = now() + PREPARATION_WINDOW_MS,
  sleep = pause, note = say }) {
  const polls = Math.ceil(PREPARATION_WINDOW_MS / PREPARATION_POLL_MS); let failure = null, told = null;
  // No request is issued on a queued reading alone: the run must read in_progress, or its GPU job
  // must while the run reads queued. Until then preparation waits, within its window, on the same
  // run and attempt, and says once in the job's log that it is waiting. A read that GitHub does not
  // answer is waited out in the same way. The wait is bounded by its count of readings as well as by
  // the clock, and it goes on only while both say so: a clock that gives no time ends it. However it
  // ends, an attempt not shown to be running is refused below.
  for (let poll = 0; poll <= polls; poll++) {
    let running = false; failure = null;
    try {
      const run = await assignedRun(api, assignment);
      assert(run.status === 'in_progress' || run.status === 'queued', 'CI run is no longer the active assigned attempt');
      running = await isRunning(api, run);
    } catch (error) { if (!(error instanceof ReadFailed)) throw error; failure = error.message; }
    if (!(now() <= deadline)) break;
    if (running) return;
    if (!(poll < polls && now() < deadline)) break;
    const waitingOn = failure === null ? 'the job' : 'GitHub';
    if (told !== waitingOn) tell(note, failure === null ? WAITING_FOR_THE_JOB : `${failure}, so no GPU request is issued yet. Reading again within the same ${PREPARATION_WINDOW_MS / 60_000} minutes.`);
    told = waitingOn;
    await sleep(Math.min(failure === null ? PREPARATION_POLL_MS : FAILED_READ_PAUSE_MS, deadline - now()));
  }
  throw new Error(failure === null ? NEVER_RUNNING : `${NEVER_RUNNING}; the last reading was not answered: ${failure}`);
}

export async function prepareDirectory(directory, prepared) {
  await mkdir(directory, { recursive: false, mode: 0o700 });
  await writeFile(resolve(directory, 'request.json'), prepared.requestBytes, { flag: 'wx', mode: 0o600 });
  await writeFile(resolve(directory, 'trusted.json'), prepared.trustedBytes, { flag: 'wx', mode: 0o600 });
  await writeFile(resolve(directory, 'READY.json'), encode({ schemaVersion: 1,
    requestSha256: sha256(prepared.requestBytes), trustedSha256: sha256(prepared.trustedBytes) }), { flag: 'wx', mode: 0o600 });
}

const EVIDENCE_POLL_MS = 20_000;
const NOT_ACCEPTED_YET = 'GPU evidence is there, but the CI run read queued and its GPU job did not read in progress, so nothing is accepted on this poll. Polling goes on until either does or the request expires.';

export async function waitForEvidence({ api, request, requestBytes, trusted, now = Date.now, sleep = pause, note = say }) {
  // Each poll reads the run and looks for the operator's status: two reads, whatever the run reads.
  // GitHub allows a repository's job tokens 1,000 reads an hour between them, and several gates may
  // wait at once, so a poll that finds no evidence makes no more.
  //
  // GitHub reports the whole run as queued for as long as a job of it waits for a runner, while
  // this job is running: seconds when runners are free, and longer than a request's life when they
  // are short (21 December 2026). So a queued reading is settled by the GPU job's own state
  // (gpuJobIsRunning), and it is asked for once there is evidence to accept, before the receipt is
  // fetched. Evidence is returned only between two readings of one poll that each show the attempt
  // running, one before the receipt is fetched and one after it has been verified. Where a reading
  // does not show that, nothing is accepted and the whole poll is made again.
  //
  // A read that GitHub does not answer holds its poll back in the same way. Any verdict on what was
  // read ends the wait at once, a worker's failure on a queued run among them. The request's
  // expiry bounds the wait.
  let held = null, told = null, failure = '';
  while (now() <= instant(request.expiresAt)) {
    held = null;
    try {
      const run = await liveRun(api, request);
      const status = await matchingStatus(api, request);
      const pointer = status === null ? null : validateStatus(status, request, now());
      if (pointer !== null) {
        held = 'queued';
        if (await isRunning(api, run)) {
          const bundleBytes = await api.get(`/repos/${REPOSITORY}/git/blobs/${pointer.blobSha}`, true);
          const gitBlobSha = createHash('sha1').update(`blob ${bundleBytes.length}\0`).update(bundleBytes).digest('hex');
          assert(gitBlobSha === pointer.blobSha, 'Git blob identity mismatch');
          const verified = verifyEvidenceBundle({ request, requestBytes, trusted, status, bundleBytes, nowMs: now(), allowExpired: false });
          if (await isRunning(api, await liveRun(api, request))) {
            assert(now() <= instant(request.expiresAt), 'GPU request expired before acceptance');
            return { ...verified, status, bundleBytes };
          }
        }
      }
    } catch (error) { if (!(error instanceof ReadFailed)) throw error; held = 'unanswered'; failure = error.message; }
    // The job's log says why nothing is accepted, once for each stretch of such polls.
    if (held !== null && held !== told) tell(note, held === 'queued' ? NOT_ACCEPTED_YET
      : `${failure}, so nothing is accepted on this poll. Polling goes on until the request expires.`);
    told = held;
    await sleep(Math.min(EVIDENCE_POLL_MS, Math.max(1, instant(request.expiresAt) - now())));
  }
  assert(held !== 'queued', 'The CI run read queued, and its GPU job not in progress, on the last poll before expiry; GPU evidence was not accepted');
  // Evidence may have been read and verified on an earlier poll, so an unanswered last one does not say that none came.
  throw new Error(held === null ? 'GPU evidence was not received before expiry'
    : `GPU evidence was not accepted before expiry; the last poll was not answered: ${failure}`);
}

async function main(argv = process.argv.slice(2), env = process.env) {
  assert(argv.length === 3 && ['prepare', 'wait'].includes(argv[0]) && argv[1] === '--output-dir', 'Usage: hosted-gate.mjs prepare|wait --output-dir PATH');
  const directory = resolve(argv[2]); const context = contextFromEnvironment(env);
  const api = new GitHubReader(env.GH_TOKEN || env.GITHUB_TOKEN);
  const inputs = await independentInputs(context);
  const readRepository = (until) => answered(() => api.get(`/repos/${REPOSITORY}`), { until });
  if (argv[0] === 'prepare') {
    // One window for both, or the job's time limit would not hold them.
    const deadline = Date.now() + PREPARATION_WINDOW_MS;
    const repository = await readRepository(deadline);
    await waitForRunStart({ api, assignment: { ...context, repositoryId: repository.id }, deadline });
    const prepared = makeRequest({ ...inputs, repository, context });
    await prepareDirectory(directory, prepared);
    process.stdout.write(`GPU request prepared for ${context.commitSha}; local GPU execution remains separate.\n`);
    return;
  }
  const requestBytes = await readFile(resolve(directory, 'request.json'));
  const trustedBytes = await readFile(resolve(directory, 'trusted.json'));
  const ready = parseJson(await readFile(resolve(directory, 'READY.json')));
  keys(ready, ['schemaVersion', 'requestSha256', 'trustedSha256']);
  assert(ready.schemaVersion === 1 && ready.requestSha256 === sha256(requestBytes)
    && ready.trustedSha256 === sha256(trustedBytes), 'Prepared files changed');
  const request = parseJson(requestBytes), trusted = parseJson(trustedBytes);
  const repository = await readRepository(instant(request.expiresAt));
  // Re-derive expectations from the current checkout and authenticated repository metadata.
  const expected = makeRequest({ ...inputs, repository, context, nonce: request.runNonce });
  validateRequest({ request, trusted, requestBytes, expected: { source: inputs.source, ...context,
    repositoryId: expected.request.repositoryId, operatorId: expected.request.operator.id,
    verifierSha256: inputs.verifierSha256, profileSha256: sha256(inputs.profileBytes) } });
  same(trusted.renderer, inputs.profile.renderer, 'Worker renderer expectation changed');
  same(trusted.runtime, inputs.profile.runtime, 'Worker runtime expectation changed');
  const result = await waitForEvidence({ api, request, requestBytes, trusted });
  const verificationBytes = encode(result.verification);
  const files = { 'accepted-bundle.json': result.bundleBytes, 'accepted-status.json': encode(result.status),
    'results.json': result.resultsBytes, 'receipt.json': encode(result.receipt), 'verification.json': verificationBytes };
  for (const [name, bytes] of Object.entries(files)) await writeFile(resolve(directory, name), bytes, { flag: 'wx', mode: 0o600 });
  await writeFile(resolve(directory, 'authenticated-result.json'), encode({ schemaVersion: 1,
    verdict: 'hosted-gpu-evidence-verified', repository: REPOSITORY, repositoryId: request.repositoryId,
    sourceCommit: request.sourceCommit, sourceTree: request.sourceTree, runId: request.runId,
    runAttempt: request.runAttempt, runNonce: request.runNonce, requestSha256: sha256(requestBytes),
    trustedSha256: request.trustedSha256, bundleSha256: result.bundleSha256, blobSha: result.blobSha,
    statusId: result.status.id, operatorId: request.operator.id, statusCreatedAt: result.status.created_at,
    resultsSha256: sha256(result.resultsBytes), verificationSha256: sha256(verificationBytes) }), { flag: 'wx', mode: 0o600 });
  process.stdout.write('Hosted gate verified five local GPU cases and retained their source-bound raw evidence.\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => { process.stderr.write(`GPU gate failed: ${error.message}\n`); process.exitCode = 1; });
}
