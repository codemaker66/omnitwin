import { appendFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { decideFromGit as gpuScopeFromGit } from '../gpu/gpu-scope.mjs';
import { changesBetween, hasSafeSegments, isPlainChange, isRecordPath } from './record-only-scope.mjs';

// The web app and the API are two packages that share only @omnitwin/types. This file answers
// one question for CI's change scope job: between two commits, did every change fall inside
// one of those two packages, in files the other side's jobs never read?
//
//   web  - every changed path is under packages/web/. The API's jobs are skipped: the database
//          gates, the API's Vitest shards, the check across them and the API image.
//   api  - every changed path is under packages/api/. The browser's and the web app's jobs are
//          skipped: the browser shards, the web app's Vitest shards, the GPU scope job and the
//          browser release gate.
//   full - anything else, and every job runs.
//
// A task's own record, a plain docs/state/tasks/T-*.md, is on neither side and is passed over. Every
// task keeps one, so a change nearly always has one beside it. No job that either path skips reads
// one: the record rule (record-only-scope.mjs) skips them all, and more, for a change of records
// alone. The one check that does read them, the committed-source policy, runs on both paths. A
// change of records alone is not this rule's to answer: here it is full.
//
// It is one of the conditions, and the workflow holds the others (see the `changes` job in
// .github/workflows/ci.yml): the run is for a pull request into the default branch that leaves
// .github/ as it was on its base, so the copy of this file that runs is the base's reviewed
// one; and, where the browser release gate is skipped, the head still passes the
// committed-source policy that the gate would have run.
//
// The rule fails closed. A base or head that is not a commit in the repository, an empty
// comparison, a path outside both packages or in both, any mode but an ordinary file, any other
// kind of change (a rename is listed as a delete and an add, so both ends must be on one side),
// a name that is not plainly safe, or any error while deciding leaves the change in full scope.
//
// Skipping one side's jobs is safe only while they read nothing the change can touch. The
// packages do not import each other, but tests and scripts read files across the line. Every
// file or folder that a skipped job reads in the other package is named in LEFT_IN_FULL_SCOPE,
// and a change to it runs every job. package-scope.test.mjs searches the two packages and the
// Dockerfile for a line that could be such a read and fails on one that has not been looked
// at; each read it knows of must be named here, and each name here must be in the tree. It
// cannot find a walk that names nothing, a path put together from parts it does not know, or
// a read made by a file outside those it searches; review holds those.
//
// An API change takes its path only when the GPU scope rule (.github/gpu/gpu-scope.mjs) asks
// for no GPU run: the browser release gate is the one reader of that run's evidence.
export const PACKAGE_SCOPE_POLICY = 'venviewer-package-scope-v1';

const PACKAGE_FOLDERS = Object.freeze({ web: 'packages/web/', api: 'packages/api/' });

// What the other side's skipped jobs read. A name that ends in a slash is a folder with
// everything under it. Each package's manifest is read by every job's install and by pnpm
// itself, and the API image copies the web app's; the rest are read by the tests named in
// package-scope.known-reads.json. Every name must be a tracked file, or a folder that holds
// tracked files: a test holds each to the tree, so a misspelt name cannot keep nothing out.
export const LEFT_IN_FULL_SCOPE = Object.freeze({
  web: Object.freeze([
    'packages/web/e2e/journeys/',
    'packages/web/package.json',
    'packages/web/public/splats/reception/',
    'packages/web/src/__tests__/fixtures/planner-note-places.json',
    'packages/web/src/lib/__tests__/time-machine.test.ts',
  ]),
  api: Object.freeze([
    'packages/api/package.json',
    'packages/api/emails/',
    'packages/api/src/__tests__/fixtures/dated-rate-lists.json',
    'packages/api/src/__tests__/fixtures/price-parity-cases.json',
    'packages/api/src/__tests__/fixtures/served-wedding-sheet.json',
    'packages/api/src/lib/plan-format.ts',
    'packages/api/src/middleware/auth.ts',
    'packages/api/src/middleware/error-normalizer.ts',
    'packages/api/src/middleware/rate-limits.ts',
    'packages/api/src/routes/configuration-reviews.ts',
    'packages/api/src/routes/configurations.ts',
    'packages/api/src/routes/events.ts',
    'packages/api/src/routes/proposals.ts',
    'packages/api/src/routes/public-configs.ts',
    'packages/api/src/routes/public-enquiries.ts',
    'packages/api/src/index.ts',
    'packages/api/src/services/email-templates.tsx',
    'packages/api/src/services/enquiry-limits.ts',
    'packages/api/src/services/hallkeeper-pdf-v2.ts',
    'packages/api/src/services/internal-demo-review.ts',
    'packages/api/src/services/layout-planning-policy.ts',
    'packages/api/src/state-machines/proposal.ts',
    'packages/api/src/utils/query.ts',
    'packages/api/src/utils/sql-state.ts',
  ]),
});

// pnpm also takes these names for a package's manifest. Which it reads when a package holds
// two manifests was not settled for every system, so neither name is a package's own change.
const OTHER_MANIFEST_NAMES = Object.freeze(['package.json5', 'package.yaml']);

// Files that change how git writes or reads other files. An attributes file can give a
// checkout other bytes for a file it names (line endings, a filter) and can hide a file from a
// search, so one inside a package is never only that package's own change.
const GIT_OWN_NAMES = Object.freeze(['.git', '.gitattributes']);

// ASCII letters, digits, dot, underscore and hyphen, starting with any of them but the hyphen:
// every name the two packages use today (`__tests__`, `.env.example`). The shared check then
// refuses a name that ends in a dot (so `.` and `..` too) and the device names Windows reserves.
const PACKAGE_SEGMENT = /^[A-Za-z0-9._][A-Za-z0-9._-]*$/u;
const SHOWN = 20;

/** Whether `path` is `left`, or lies under it when `left` names a folder. Letter case is ignored. */
function isOrIsUnder(path, left) {
  const folded = path.toLowerCase(), name = left.toLowerCase();
  return name.endsWith('/') ? folded.startsWith(name) || folded === name.slice(0, -1) : folded === name;
}

/**
 * The side a path is on: 'web' or 'api' when it lies in that package, has a plainly safe name,
 * is neither git's own file nor another name for the package's manifest, and is not something
 * the other side's jobs read; otherwise null.
 */
export function packageSideOf(path) {
  if (typeof path !== 'string') return null;
  const side = Object.keys(PACKAGE_FOLDERS).find((key) => path.startsWith(PACKAGE_FOLDERS[key]));
  if (side === undefined || !hasSafeSegments(path, PACKAGE_SEGMENT)) return null;
  if (path.split('/').some((segment) => GIT_OWN_NAMES.includes(segment.toLowerCase()))) return null;
  if (OTHER_MANIFEST_NAMES.includes(path.slice(PACKAGE_FOLDERS[side].length).toLowerCase())) return null;
  return LEFT_IN_FULL_SCOPE[side].some((left) => isOrIsUnder(path, left)) ? null : side;
}

/** Whether a path is one task's own record. The shared task list and the session logs are not: nothing new goes into them. */
export function isTaskRecord(path) {
  return isRecordPath(path) && /^docs\/state\/tasks\/T-[^/]+\.md$/u.test(path);
}

/**
 * Decides which side a change set is on.
 * `changes` lists `{ status, path, oldMode, newMode }` rows as `git diff --raw --no-renames` gives them.
 */
export function packageScope(changes) {
  if (!Array.isArray(changes) || changes.length === 0)
    return { scope: 'full', reason: 'no changed files to compare', outside: [] };
  const sides = new Set();
  const outside = [];
  for (const change of changes) {
    if (isPlainChange(change) && isTaskRecord(change.path)) continue;
    const side = isPlainChange(change) ? packageSideOf(change.path) : null;
    if (side === null) outside.push(change);
    else sides.add(side);
  }
  if (outside.length > 0)
    return { scope: 'full', reason: 'the change reaches beyond the plain files of one package', outside: outside.slice(0, SHOWN) };
  if (sides.size === 0)
    return { scope: 'full', reason: 'only task records changed, which is for the record rule to answer', outside: [] };
  if (sides.size !== 1)
    return { scope: 'full', reason: 'the change touches both the web app and the API', outside: [] };
  const [scope] = sides;
  return { scope, reason: `every changed file is a plain file of ${scope === 'web' ? 'the web app' : 'the API'}, or a record beside it`, outside: [] };
}

const decided = (base, head, decision, changedFiles) => ({ schemaVersion: 1, policy: PACKAGE_SCOPE_POLICY,
  base: typeof base === 'string' && base !== '' ? base : null, head: typeof head === 'string' && head !== '' ? head : null,
  ...decision, changedFiles });
const fullScope = (base, head, reason, changedFiles = null) => decided(base, head, { scope: 'full', reason, outside: [] }, changedFiles);

/**
 * Compares two commits that are both present in the repository at `cwd`. `gpuScope` is the
 * GPU scope rule's own comparison of the same two commits.
 */
export function decideFromGit(base, head, cwd = process.cwd(), gpuScope = gpuScopeFromGit) {
  const compared = changesBetween(base, head, cwd);
  if (compared.changes === undefined) return fullScope(base, head, compared.reason);
  const decision = packageScope(compared.changes);
  if (decision.scope === 'api') {
    let gpu;
    try { gpu = gpuScope(base, head, cwd); } catch (error) {
      return fullScope(base, head, `the GPU scope rule could not decide: ${error.message}`, compared.changes.length);
    }
    if (gpu === null || typeof gpu !== 'object' || gpu.required !== false)
      return fullScope(base, head, 'the GPU scope rule asks for the GPU run, which only the browser release gate reads', compared.changes.length);
    // On this path the GPU scope job and the release gate are skipped, and they are what keeps
    // the GPU scope rule's answer on any other run. So the decision carries it into this job's log.
    const said = { policy: typeof gpu.policy === 'string' ? gpu.policy : null, required: false, reasons: Array.isArray(gpu.reasons) ? gpu.reasons : [] };
    return decided(base, head, { ...decision, gpu: said }, compared.changes.length);
  }
  return decided(base, head, decision, compared.changes.length);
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
    process.stdout.write(`::warning::Package scope could not be decided, so every job runs: ${error.message}\n`);
  }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `package_scope=${decision.scope}\n`);
  process.stdout.write(`${JSON.stringify(decision, null, 2)}\n`);
}

/**
 * Whether node was started with this file. Node names the main module by its real path, so a
 * start through a linked folder must be compared by real path too. Taken for an import, the
 * file would decide nothing; the workflow reads a missing answer as full scope.
 */
function startedWithThisFile() {
  const entry = process.argv[1];
  if (!entry) return false;
  if (import.meta.url === pathToFileURL(resolve(entry)).href) return true;
  try { return import.meta.url === pathToFileURL(realpathSync(resolve(entry))).href; } catch { return false; }
}

if (startedWithThisFile()) main();
