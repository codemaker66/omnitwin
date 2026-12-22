import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// The task list and the session logs are the project's record of work. This file answers one
// question for CI's change scope job: between two commits, did anything change other than
// plain record files?
//
// It is one of three conditions, and the workflow holds the other two (see the `changes` job
// in .github/workflows/ci.yml). All three must hold before CI skips its heavy jobs:
//
//   1. The run is for a pull request into the default branch, and nothing under .github/
//      differs between the pull request's base and its head. The workflow checks both in
//      plain shell before it runs this file, so the copy that runs is always the base's
//      reviewed one. It also chooses the base (the merge commit's first parent) and passes
//      it in. The workflow itself is the pull request's own copy: review holds it, and so
//      does this condition, since a pull request that changes it changes .github.
//   2. This file: every changed path is a record file that was added, modified or deleted as
//      an ordinary file, under a name that is safe on every system.
//   3. The head still passes the committed-source policy (.github/gpu/source_manifest.py).
//      That is the one CI check that reads every tracked path, record files included.
//
// The rule fails closed. A base or head that is not a commit in the repository, an empty
// comparison, any other path, any mode but an ordinary file, any other kind of change (a
// rename is listed as a delete and an add, so both ends must be records), or any error while
// deciding leaves the change in full scope and every job runs.
//
// Skipping every other check for these files is safe only while none of those checks reads
// them. A test, script or config that starts to read a record file must take its path out of
// RECORD_PATHS in the same change. record-only-scope.test.mjs searches the code and config
// outside docs/ for a line that could be such a read, and fails on one that has not been
// looked at. It cannot find a walk that names nothing; review holds those.
export const RECORD_ONLY_POLICY = 'venviewer-record-only-scope-v2';

// docs/state/tasks/ is where a task keeps a record file of its own, so that tasks no longer
// edit one shared list.
export const RECORD_PATHS = Object.freeze([
  /^docs\/state\/tasks\.md$/u,
  /^docs\/state\/tasks\/(?:[^/]+\/)*[^/]+\.md$/u,
  /^docs\/sessions\/(?:[^/]+\/)*[^/]+\.md$/u,
]);

// Narrower than the committed-source policy on purpose: ASCII letters, digits, dot, underscore
// and hyphen, starting with a letter or digit. That leaves out every name the policy refuses
// for its characters (a colon, a space, a trailing dot, a control character, another Unicode
// form) and the device names Windows reserves, with or without an extension.
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const RESERVED_SEGMENT = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu;
const ORDINARY_FILE = '100644';
const ABSENT = '000000';
const COMMIT = /^[0-9a-f]{40}$/u;
const SHOWN = 20;

/**
 * Whether every segment of a path matches `segment`, ends in no dot and is no device name that
 * Windows reserves. The package rule (package-scope.mjs) shares this with a pattern of its own.
 */
export function hasSafeSegments(path, segment = SAFE_SEGMENT) {
  return typeof path === 'string' && path.split('/').every((part) => segment.test(part) && !part.endsWith('.') && !RESERVED_SEGMENT.test(part));
}

export function isRecordPath(path) {
  if (typeof path !== 'string' || !RECORD_PATHS.some((pattern) => pattern.test(path))) return false;
  return hasSafeSegments(path);
}

/** Whether a row adds, modifies or deletes an ordinary file, with the modes git gives for that. */
export function isPlainChange(change) {
  if (change === null || typeof change !== 'object') return false;
  const { status, oldMode, newMode } = change;
  if (status === 'A') return oldMode === ABSENT && newMode === ORDINARY_FILE;
  if (status === 'M') return oldMode === ORDINARY_FILE && newMode === ORDINARY_FILE;
  if (status === 'D') return oldMode === ORDINARY_FILE && newMode === ABSENT;
  return false;
}

function isRecordChange(change) {
  return isPlainChange(change) && isRecordPath(change.path);
}

/**
 * Decides whether a change set is records only.
 * `changes` lists `{ status, path, oldMode, newMode }` rows as `git diff --raw --no-renames` gives them.
 */
export function recordOnly(changes) {
  if (!Array.isArray(changes) || changes.length === 0)
    return { recordOnly: false, reason: 'no changed files to compare', outside: [] };
  const outside = changes.filter((change) => !isRecordChange(change));
  if (outside.length > 0)
    return { recordOnly: false, reason: 'the change reaches beyond plain record files', outside: outside.slice(0, SHOWN) };
  return { recordOnly: true, reason: 'every changed file is a plain record file', outside: [] };
}

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

function isCommit(sha, cwd) {
  if (typeof sha !== 'string' || !COMMIT.test(sha) || /^0+$/u.test(sha)) return false;
  try { git(['cat-file', '-e', `${sha}^{commit}`], cwd); return true; } catch { return false; }
}

const fullScope = (base, head, reason) => ({ schemaVersion: 2, policy: RECORD_ONLY_POLICY,
  base: typeof base === 'string' && base !== '' ? base : null, head: typeof head === 'string' && head !== '' ? head : null,
  recordOnly: false, reason, outside: [], changedFiles: null });

// One `git diff --raw -z` row: ":<old mode> <new mode> <old id> <new id> <status>", then the path.
const RAW_ROW = /^:([0-7]{6}) ([0-7]{6}) [0-9a-f]{40} [0-9a-f]{40} ([A-Z][0-9]*)$/u;

/**
 * The rows of `git diff --raw --no-renames` between two commits that are both present in the
 * repository at `cwd`, as `{ changes }`; or `{ reason }` when there is nothing to trust.
 */
export function changesBetween(base, head, cwd = process.cwd()) {
  if (!isCommit(head, cwd)) return { reason: 'head is not an existing full commit' };
  if (!isCommit(base, cwd)) return { reason: 'no comparable base commit' };
  const fields = git(['diff', '--raw', '--no-renames', '--abbrev=40', '-z', base, head], cwd).split('\u0000');
  if (fields.at(-1) === '') fields.pop();
  if (fields.length % 2 !== 0) return { reason: 'unexpected git diff output' };
  const changes = [];
  for (let index = 0; index < fields.length; index += 2) {
    const row = RAW_ROW.exec(fields[index]);
    if (row === null) return { reason: 'unexpected git diff output' };
    changes.push({ status: row[3], path: fields[index + 1], oldMode: row[1], newMode: row[2] });
  }
  return { changes };
}

/** Compares two commits that are both present in the repository at `cwd`. */
export function decideFromGit(base, head, cwd = process.cwd()) {
  const compared = changesBetween(base, head, cwd);
  if (compared.changes === undefined) return fullScope(base, head, compared.reason);
  return { schemaVersion: 2, policy: RECORD_ONLY_POLICY, base, head, ...recordOnly(compared.changes), changedFiles: compared.changes.length };
}

function args(argv) {
  const values = new Map();
  if (argv.length % 2 !== 0) throw new Error('options require values');
  for (let index = 0; index < argv.length; index += 2) {
    if (!argv[index].startsWith('--') || values.has(argv[index])) throw new Error('invalid or duplicate option');
    values.set(argv[index], argv[index + 1]);
  }
  return values;
}

function main() {
  let decision;
  try {
    const values = args(process.argv.slice(2));
    if (!(values.size === 2 && typeof values.get('--base') === 'string' && typeof values.get('--head') === 'string'))
      throw new Error('expected --base and --head');
    decision = decideFromGit(values.get('--base'), values.get('--head'));
  } catch (error) {
    // A failure to decide is a decision to run everything, not a failed job.
    decision = fullScope(null, null, `could not decide: ${error.message}`);
    process.stdout.write(`::warning::Record-only scope could not be decided, so every job runs: ${error.message}\n`);
  }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `record_only=${decision.recordOnly}\n`);
  process.stdout.write(`${JSON.stringify(decision, null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
