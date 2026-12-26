import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// The GPU run measures the Twin benchmark on the operator's workstation. It is
// required when a change can reach what that run measures: the renderer, the
// tour, the benchmark and the toolchain that serves them (Blake's decision,
// 26 September 2026). Other changes ship on the CPU browser gate alone. When
// the change cannot be compared with a base commit, or git cannot read a file
// that it changes, the run is required. A
// change to the gate's own tooling under .github/gpu/ is in scope too, so that
// it proves itself on its own GPU run (release lead's review of T-795, 3 Dec 2026).
// That rule works by exclusion, so any new file there is in by default. Only
// files at the folder's top level that never run in the GPU gate are left out:
// its prose (*.md), the CPU browser gate's inventory and reconciler
// (browser-baseline.json, reconcile-browser*.mjs) and its unit tests
// (*.test.mjs, test_*.py).
export const GPU_SCOPE_POLICY = 'venviewer-gpu-scope-v1';
const PATH_RULES = Object.freeze([
  ['GPU gate tooling', /^\.github\/gpu\/(?!(?:[^/]+\.md|browser-baseline\.json|reconcile-browser[^/]*\.mjs|[^/]+\.test\.mjs|test_[^/]+\.py)$)/u],
  ['benchmark', /^packages\/web\/e2e\/twin-performance\.spec\.ts$/u],
  ['benchmark configuration', /^packages\/web\/(?:playwright|vite)\.config\.ts$/u],
  ['tour', /^packages\/web\/src\/twin\//u],
  // Two files of the tour that stand outside its folder: the page that /tour opens, and the names and
  // sizes of the pictures it loads, which the benchmark reads too. Neither imports three.
  ['tour', /^packages\/web\/src\/pages\/TwinPage\.tsx$/u],
  ['tour', /^packages\/types\/src\/twin\.ts$/u],
  ['renderer', /^packages\/web\/src\/components\/(?:scene|rooms|meshes|cloth)\//u],
  ['renderer', /^packages\/web\/src\/(?:lib|hooks|data)\/[^/]*splat[^/]*$/iu],
  ['renderer', /^packages\/web\/src\/workers\//u],
  ['shader', /\.(?:glsl|wgsl|vert|frag)$/u],
]);
const SOURCE_FILE = /^packages\/web\/.+\.(?:[cm]?[jt]sx?)$/u;
const RENDERER_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["'](?:three(?:[-/][^"']*)?|@react-three\/[^"']+)["']/u;
const TOOLCHAIN_FILES = new Set(['pnpm-lock.yaml', 'package.json', 'packages/web/package.json']);
const TOOLCHAIN_CHANGE = /(?:^|[^\w-])(?:three[\w-]*|@react-three\/[\w-]+|@?playwright(?:\/test|-core)?|vite)(?![\w-])/u;
const COMMIT = /^[0-9a-f]{40}$/u;
const requireThat = (condition, message) => { if (!condition) throw new Error(message); };

/**
 * Decides whether a change set needs the GPU run.
 * `changes` lists `{ status, path }` rows (A, M, D, T, …); `readBase`/`readHead`
 * return a file's text at the base/head commit (or null), and
 * `changedLines(path)` returns only the added and removed lines of a toolchain
 * file's diff. One that throws could not read a file it was asked for: nobody
 * knows what that file holds, so the change needs the run.
 */
export function gpuScope({ changes, readBase, readHead, changedLines }) {
  requireThat(Array.isArray(changes), 'change list missing');
  const reasons = [];
  for (const { status, path } of changes) {
    requireThat(typeof path === 'string' && path.length > 0 && typeof status === 'string', 'invalid change row');
    for (const [rule, pattern] of PATH_RULES) {
      if (pattern.test(path)) { reasons.push({ path, rule }); break; }
    }
    const read = (reader) => {
      try { return reader(path); } catch { reasons.push({ path, rule: 'could not be read' }); return null; }
    };
    if (SOURCE_FILE.test(path)) {
      const texts = [status === 'D' ? null : read(readHead), status === 'A' ? null : read(readBase)];
      if (texts.some((text) => typeof text === 'string' && RENDERER_IMPORT.test(text)))
        reasons.push({ path, rule: 'imports three or React Three' });
    }
    if (TOOLCHAIN_FILES.has(path) && read(changedLines)?.some((line) => TOOLCHAIN_CHANGE.test(line)))
      reasons.push({ path, rule: 'renderer or benchmark toolchain dependency' });
  }
  const unique = [...new Map(reasons.map((reason) => [`${reason.path}\u0000${reason.rule}`, reason])).values()];
  return { required: unique.length > 0, reasons: unique, changedFiles: changes.length };
}

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

function isCommit(sha, cwd) {
  if (!COMMIT.test(sha) || /^0+$/u.test(sha)) return false;
  try { git(['cat-file', '-e', `${sha}^{commit}`], cwd); return true; } catch { return false; }
}

// Asked only for a side of the comparison on which git's own list of changes has the file: a failure here is never a missing file.
const textAt = (commit, path, cwd) => git(['show', `${commit}:${path}`], cwd);

export function decideFromGit(base, head, cwd = process.cwd()) {
  requireThat(COMMIT.test(head) && isCommit(head, cwd), 'head must be an existing full commit');
  if (!isCommit(base, cwd)) {
    return { schemaVersion: 1, policy: GPU_SCOPE_POLICY, base: base || null, head, required: true,
      reasons: [{ path: null, rule: 'no comparable base commit' }], changedFiles: null };
  }
  const fields = git(['diff', '--name-status', '--no-renames', '-z', base, head], cwd).split('\u0000');
  if (fields.at(-1) === '') fields.pop();
  requireThat(fields.length % 2 === 0, 'unexpected git diff output');
  const changes = [];
  for (let index = 0; index < fields.length; index += 2) changes.push({ status: fields[index], path: fields[index + 1] });
  const decision = gpuScope({ changes,
    readBase: (path) => textAt(base, path, cwd), readHead: (path) => textAt(head, path, cwd),
    changedLines: (path) => git(['diff', '--unified=0', base, head, '--', path], cwd).split('\n')
      .filter((line) => /^[+-](?![+-]{2}\s)/u.test(line)) });
  return { schemaVersion: 1, policy: GPU_SCOPE_POLICY, base, head, ...decision };
}

const PARENT = /^parent ([0-9a-f]{40})$/u;

/** The parents a raw commit object (`git cat-file commit`) names in its header, which ends at the first blank line. */
export function commitParents(raw) {
  requireThat(typeof raw === 'string', 'commit object missing');
  const end = raw.indexOf('\n\n');
  return (end === -1 ? raw : raw.slice(0, end)).split('\n')
    .flatMap((line) => { const match = PARENT.exec(line); return match ? [match[1]] : []; });
}

/**
 * The commit a change is compared with. A pull request runs on GitHub's merge commit, whose first
 * parent is the base branch as merged, so the comparison is exactly the pull request's change. Not
 * pull_request.base.sha: that can be an older base (#421, 13 Nov 2026, was charged with master's own
 * later Twin files). Anything but a two-parent merge fails closed: no base, so the GPU run is
 * required. A push compares with the last commit before it whose run was green
 * (last-green.mjs), which the caller names; none is no base.
 */
export function selectBase({ event, lastGreen, mergeCommit }) {
  if (event === 'pull_request') {
    const parents = typeof mergeCommit === 'string' ? commitParents(mergeCommit) : [];
    return parents.length === 2 ? parents[0] : '';
  }
  return typeof lastGreen === 'string' ? lastGreen : '';
}

export function baseFromGit(event, lastGreen, head, cwd = process.cwd()) {
  if (event !== 'pull_request') return selectBase({ event, lastGreen });
  if (!COMMIT.test(head)) return '';
  let mergeCommit = null;
  try { mergeCommit = git(['cat-file', 'commit', head], cwd); } catch { return ''; }
  return selectBase({ event, lastGreen, mergeCommit });
}

function args(argv) {
  const values = new Map();
  requireThat(argv.length % 2 === 0, 'options require values');
  for (let i = 0; i < argv.length; i += 2) {
    requireThat(argv[i].startsWith('--') && !values.has(argv[i]), 'invalid or duplicate option');
    values.set(argv[i], argv[i + 1]);
  }
  return values;
}

function main() {
  const values = args(process.argv.slice(2));
  if (values.has('--event')) {
    // Base selection only: print the commit to compare with, or an empty line when there is none.
    const head = values.get('--head');
    requireThat(typeof head === 'string' && values.has('--last-green') && values.size === 3,
      'expected --event, --last-green and --head');
    process.stdout.write(`${baseFromGit(values.get('--event'), values.get('--last-green'), head)}\n`);
    return;
  }
  const base = values.get('--base') ?? '', head = values.get('--head'), output = values.get('--output');
  requireThat(typeof head === 'string' && typeof output === 'string' && values.size === 3, 'expected --base, --head and --output');
  const decision = decideFromGit(base, head);
  writeFileSync(resolve(output), `${JSON.stringify(decision, null, 2)}\n`, { flag: 'wx' });
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `required=${decision.required}\n`);
  process.stdout.write(`${JSON.stringify(decision, null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { main(); } catch (error) { process.stderr.write(`GPU scope rejected: ${error.message}\n`); process.exitCode = 1; }
}
