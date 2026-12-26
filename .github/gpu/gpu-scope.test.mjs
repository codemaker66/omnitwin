import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { baseFromGit, commitParents, decideFromGit, GPU_SCOPE_POLICY, gpuScope, selectBase } from './gpu-scope.mjs';

function decide(changes, { base = {}, head = {}, lines = {} } = {}) {
  return gpuScope({ changes,
    readBase: (path) => base[path] ?? null, readHead: (path) => head[path] ?? null,
    changedLines: (path) => lines[path] ?? [] });
}

test('desk, Diary, API and document changes do not need the GPU run', () => {
  const result = decide([
    { status: 'M', path: 'packages/web/src/components/dashboard/enquiries/EnquiryPanel.tsx' },
    { status: 'M', path: 'packages/web/src/pages/diary/DiaryBoardPage.tsx' },
    { status: 'A', path: 'packages/api/src/routes/requests.ts' },
    { status: 'M', path: 'docs/sessions/2026-09-26.md' },
    { status: 'M', path: 'packages/web/index.html' },
    { status: 'M', path: '.github/workflows/deploy.yml' },
    { status: 'M', path: 'github/gpu/look-alike.mjs' },
  ], { head: { 'packages/web/src/components/dashboard/enquiries/EnquiryPanel.tsx': 'import { useState } from "react";' } });
  assert.deepEqual(result, { required: false, reasons: [], changedFiles: 7 });
});

// The GPU gate's own tooling proves itself on its own run. The rule works by exclusion: only files at
// .github/gpu/'s top level that never run in the GPU gate are left out, and anything new is in.
const inScope = (path) => {
  for (const status of ['A', 'M', 'D']) {
    assert.deepEqual(decide([{ status, path }]), { required: true, reasons: [{ path, rule: 'GPU gate tooling' }], changedFiles: 1 }, `${status} ${path}`);
  }
};
const outOfScope = (path) => {
  for (const status of ['A', 'M', 'D']) assert.deepEqual(decide([{ status, path }]), { required: false, reasons: [], changedFiles: 1 }, `${status} ${path}`);
};
test('the publisher and the pinned benchmark fixture are in GPU scope', () => {
  for (const path of ['.github/gpu/publish-result.mjs', '.github/gpu/fixtures/pinned-twin-performance.spec.ts']) inScope(path);
});
test('every file the GPU gate runs or reads is in GPU scope, the scope rules included', () => {
  for (const name of ['hosted-gate.mjs', 'verify-receipt.mjs', 'gpu-scope.mjs', 'run-worker.py', 'source_manifest.py', 'read-request-zip.py',
    'worker-inner.sh', 'probe-runtime.cjs', 'gpu-tests.txt', 'worker-profile.json', 'fixtures/retained-rtx4090-results.json']) inScope(`.github/gpu/${name}`);
});
test('an unknown new file under .github/gpu/ is in GPU scope by default', () => {
  for (const name of ['new-helper.mjs', 'launch-worker.ps1', 'policy.yaml', 'tools/new-probe.cjs', 'fixtures/notes.md', 'fixtures/case.test.mjs']) inScope(`.github/gpu/${name}`);
});
for (const [kind, names] of [
  ['the gate\'s prose (*.md)', ['HOSTED_GATE.md', 'PUBLISHING.md', 'README.md', 'NEW-NOTE.md']],
  ['the CPU browser gate\'s inventory (browser-baseline.json)', ['browser-baseline.json']],
  ['the CPU browser gate\'s reconciler (reconcile-browser*.mjs)', ['reconcile-browser.mjs', 'reconcile-browser-report.mjs']],
  ['the gate\'s node unit tests (*.test.mjs)', ['publish-result.test.mjs', 'gpu-scope.test.mjs', 'new-helper.test.mjs']],
  ['the gate\'s Python unit tests (test_*.py)', ['test_run_worker.py', 'test_source_manifest.py', 'test_new_helper.py']],
]) test(`${kind} under .github/gpu/ stays out of GPU scope`, () => { for (const name of names) outOfScope(`.github/gpu/${name}`); });

for (const [path, rule] of [
  ['packages/web/e2e/twin-performance.spec.ts', 'benchmark'],
  ['packages/web/playwright.config.ts', 'benchmark configuration'],
  ['packages/web/vite.config.ts', 'benchmark configuration'],
  ['packages/web/src/twin/TwinViewer.tsx', 'tour'],
  ['packages/web/src/twin/__fixtures__/twin-fixture.ts', 'tour'],
  ['packages/web/src/pages/TwinPage.tsx', 'tour'],
  ['packages/types/src/twin.ts', 'tour'],
  ['packages/web/src/components/scene/NativeSplatLayer.tsx', 'renderer'],
  ['packages/web/src/lib/native-splat-decode.ts', 'renderer'],
  ['packages/web/src/hooks/use-room-runtime-splat.ts', 'renderer'],
  ['packages/web/src/workers/splat-decoder.worker.ts', 'renderer'],
  ['packages/web/src/shaders/cutaway.frag', 'shader'],
]) {
  test(`${path} needs the GPU run (${rule})`, () => {
    const result = decide([{ status: 'M', path }]);
    assert.equal(result.required, true);
    assert.deepEqual(result.reasons[0], { path, rule });
  });
}

test('of the pages and of the shared types only the tour\'s own are in GPU scope, however they change', () => {
  for (const path of ['packages/web/src/pages/TwinPage.tsx', 'packages/types/src/twin.ts']) {
    for (const status of ['A', 'M', 'D', 'T']) assert.deepEqual(decide([{ status, path }]), { required: true, reasons: [{ path, rule: 'tour' }], changedFiles: 1 }, `${status} ${path}`);
  }
  for (const path of ['packages/web/src/pages/diary/TwinPage.tsx', 'packages/web/src/pages/TwinPageNotes.tsx', 'packages/web/src/__tests__/TwinPage.test.tsx',
    'packages/types/src/contracts.ts', 'packages/types/src/twin-notes.ts', 'packages/types/src/__tests__/twin.test.ts']) outOfScope(path);
});

test('a web source file that imports three or React Three needs the GPU run', () => {
  const path = 'packages/web/src/components/editor/FurnitureGhost.tsx';
  for (const text of ['import * as THREE from "three";', "import { OrbitControls } from 'three/addons/controls/OrbitControls.js';",
    'import { Canvas } from "@react-three/fiber";', 'const three = await import("three");']) {
    const result = decide([{ status: 'M', path }], { head: { [path]: text } });
    assert.deepEqual(result.reasons, [{ path, rule: 'imports three or React Three' }], text);
  }
});

test('removing the last three import, or deleting a renderer file, still needs the GPU run', () => {
  const path = 'packages/web/src/lib/room-lighting.ts';
  assert.equal(decide([{ status: 'M', path }], { base: { [path]: 'import { Color } from "three";' }, head: { [path]: 'export {};' } }).required, true);
  assert.equal(decide([{ status: 'D', path }], { base: { [path]: 'import { Color } from "three";' } }).required, true);
});

test('a file that cannot be read asks for the GPU run, and one that is not there does not', () => {
  const path = 'packages/web/src/lib/room-lighting.ts', broken = () => { throw new Error('no such object'); };
  const reasons = [{ path, rule: 'could not be read' }];
  const readable = () => 'export {};';
  const ask = (status, readBase, readHead) => gpuScope({ changes: [{ status, path }], readBase, readHead, changedLines: () => [] });
  assert.deepEqual(ask('M', broken, readable), { required: true, reasons, changedFiles: 1 });
  assert.deepEqual(ask('M', readable, broken).reasons, reasons);
  assert.deepEqual(ask('D', broken, readable).reasons, reasons);
  assert.deepEqual(ask('A', readable, broken).reasons, reasons);
  // Neither side is read where the change says that there is none.
  assert.equal(ask('A', broken, readable).required, false);
  assert.equal(ask('D', readable, broken).required, false);
  // The changed lines of a toolchain file are read as well.
  const lock = gpuScope({ changes: [{ status: 'M', path: 'pnpm-lock.yaml' }], readBase: readable, readHead: readable, changedLines: broken });
  assert.deepEqual(lock.reasons, [{ path: 'pnpm-lock.yaml', rule: 'could not be read' }]);
});

test('only renderer, benchmark and serving dependencies in lockfile changes need the GPU run', () => {
  const lock = 'pnpm-lock.yaml';
  assert.equal(decide([{ status: 'M', path: lock }], { lines: { [lock]: ['+  zod@3.24.2:', '-  zod@3.24.1:'] } }).required, false);
  assert.equal(decide([{ status: 'M', path: lock }], { lines: { [lock]: ['+  vitest@3.2.5:', "+  '@vitejs/plugin-react@4.3.5':"] } }).required, false);
  for (const line of ['+  three@0.187.0:', "+    '@react-three/fiber': 9.2.0", "+  '@playwright/test@1.60.0':", '+  vite@6.4.0:', '+  three-mesh-bvh@0.9.1:']) {
    const result = decide([{ status: 'M', path: lock }], { lines: { [lock]: [line] } });
    assert.deepEqual(result.reasons, [{ path: lock, rule: 'renderer or benchmark toolchain dependency' }], line);
  }
  const manifest = 'packages/web/package.json';
  assert.equal(decide([{ status: 'M', path: manifest }], { lines: { [manifest]: ['+    "three": "^0.187.0",'] } }).required, true);
  assert.equal(decide([{ status: 'M', path: manifest }], { lines: { [manifest]: ['+    "zod": "^3.24.2",'] } }).required, false);
});

test('rows are validated and repeated reasons are reported once', () => {
  assert.throws(() => decide([{ status: 'M' }]), /invalid change row/);
  const path = 'packages/web/src/twin/TwinViewer.tsx';
  const result = decide([{ status: 'M', path }, { status: 'M', path }], { head: { [path]: 'import * as THREE from "three";' } });
  assert.deepEqual(result.reasons, [{ path, rule: 'tour' }, { path, rule: 'imports three or React Three' }]);
});

function repository() {
  const root = mkdtempSync(join(tmpdir(), 'gpu-scope-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 'Scope Test', GIT_AUTHOR_EMAIL: 'scope@example.invalid',
      GIT_COMMITTER_NAME: 'Scope Test', GIT_COMMITTER_EMAIL: 'scope@example.invalid' } }).trim();
  git('init', '--quiet');
  const commit = (files, message) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    git('add', '--all'); git('commit', '--quiet', '--allow-empty', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  return { root, git, commit, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('git comparison: a desk change skips the run and a tour change requires it', (t) => {
  const repo = repository(); t.after(repo.cleanup);
  const first = repo.commit({ 'packages/web/src/components/dashboard/Desk.tsx': 'export const desk = 1;\n' }, 'desk');
  const desk = repo.commit({ 'packages/web/src/components/dashboard/Desk.tsx': 'export const desk = 2;\n',
    'docs/note.md': 'note\n' }, 'desk again');
  const tour = repo.commit({ 'packages/web/src/twin/TwinViewer.tsx': 'import * as THREE from "three";\n' }, 'tour');
  const quiet = decideFromGit(first, desk, repo.root);
  assert.equal(quiet.required, false);
  assert.equal(quiet.changedFiles, 2);
  const loud = decideFromGit(desk, tour, repo.root);
  assert.equal(loud.required, true);
  assert.deepEqual(loud.reasons.map((reason) => reason.rule), ['tour', 'imports three or React Three']);
});

test('git comparison: a change to the publisher and the task list alone requires the run', (t) => {
  const repo = repository(); t.after(repo.cleanup);
  const first = repo.commit({ '.github/gpu/publish-result.mjs': 'export const sends = 1;\n', 'docs/state/tasks.md': 'row\n' }, 'publisher');
  const next = repo.commit({ '.github/gpu/publish-result.mjs': 'export const sends = 4;\n', 'docs/state/tasks.md': 'row, edited\n' }, 'publisher again');
  const result = decideFromGit(first, next, repo.root);
  assert.equal(result.required, true);
  assert.deepEqual(result.reasons, [{ path: '.github/gpu/publish-result.mjs', rule: 'GPU gate tooling' }]);
});

test('git comparison: a file whose old text is damaged in the checkout requires the run', (t) => {
  const repo = repository(); t.after(repo.cleanup);
  const path = 'packages/web/src/lib/room-lighting.ts';
  const base = repo.commit({ [path]: 'import { Color } from "three";\n' }, 'three');
  const head = repo.commit({ [path]: 'export {};\n' }, 'without three');
  const imports = { path, rule: 'imports three or React Three' };
  assert.deepEqual(decideFromGit(base, head, repo.root).reasons, [imports]);
  const oid = repo.git('rev-parse', `${base}:${path}`), object = join(repo.root, '.git', 'objects', oid.slice(0, 2), oid.slice(2));
  chmodSync(object, 0o644); rmSync(object);
  assert.deepEqual(decideFromGit(base, head, repo.root), { schemaVersion: 1, policy: GPU_SCOPE_POLICY, base, head,
    required: true, reasons: [{ path, rule: 'could not be read' }], changedFiles: 1 });
});

test('git comparison: a missing, zero or unknown base requires the run; an unknown head is refused', (t) => {
  const repo = repository(); t.after(repo.cleanup);
  const head = repo.commit({ 'docs/note.md': 'note\n' }, 'docs');
  for (const base of ['', '0'.repeat(40), 'f'.repeat(40)]) {
    const result = decideFromGit(base, head, repo.root);
    assert.equal(result.required, true, base);
    assert.deepEqual(result.reasons, [{ path: null, rule: 'no comparable base commit' }]);
  }
  assert.throws(() => decideFromGit(head, 'e'.repeat(40), repo.root), /head must be an existing full commit/);
});

const A = 'a'.repeat(40), B = 'b'.repeat(40), C = 'c'.repeat(40);
const commitObject = (parents, message) =>
  `tree ${'d'.repeat(40)}\n${parents.map((sha) => `parent ${sha}\n`).join('')}author x <x@example.invalid> 0 +0000\n` +
  `committer x <x@example.invalid> 0 +0000\n\n${message}\n`;

test('base selection reads parents from the commit header alone', () => {
  assert.deepEqual(commitParents(commitObject([A, B], 'Merge B into A')), [A, B]);
  assert.deepEqual(commitParents(commitObject([A], `a message line that looks like a header\nparent ${C}`)), [A]);
  assert.deepEqual(commitParents(commitObject([], 'root')), []);
  assert.throws(() => commitParents(null), /commit object missing/);
});

test('a pull request compares with its merge commit\'s first parent; anything but a two-parent merge fails closed', () => {
  assert.equal(selectBase({ event: 'pull_request', lastGreen: C, mergeCommit: commitObject([A, B], 'merge') }), A);
  for (const parents of [[], [A], [A, B, C]])
    assert.equal(selectBase({ event: 'pull_request', lastGreen: C, mergeCommit: commitObject(parents, 'x') }), '', parents.length);
  assert.equal(selectBase({ event: 'pull_request', lastGreen: C, mergeCommit: null }), '');
  assert.equal(selectBase({ event: 'push', lastGreen: C }), C);
  assert.equal(selectBase({ event: 'push' }), '');
});

test('git base selection: a real merge gives its first parent; a single-parent head leaves the change in scope', (t) => {
  const repo = repository(); t.after(repo.cleanup);
  const base = repo.commit({ 'docs/base.md': 'base\n' }, 'base');
  repo.git('checkout', '--quiet', '-b', 'topic');
  repo.commit({ 'packages/web/src/twin/Tour.tsx': 'export const tour = 1;\n' }, 'topic');
  repo.git('checkout', '--quiet', '-');
  const main = repo.commit({ 'docs/main.md': 'main\n' }, 'main moves on');
  repo.git('merge', '--quiet', '--no-ff', '--no-edit', 'topic');
  const merge = repo.git('rev-parse', 'HEAD');
  assert.equal(baseFromGit('pull_request', '', merge, repo.root), main);
  assert.equal(decideFromGit(baseFromGit('pull_request', '', merge, repo.root), merge, repo.root).changedFiles, 1);
  assert.equal(baseFromGit('pull_request', '', main, repo.root), '');
  assert.equal(decideFromGit(baseFromGit('pull_request', '', main, repo.root), main, repo.root).required, true);
  assert.equal(baseFromGit('pull_request', '', 'e'.repeat(40), repo.root), '');
  assert.equal(baseFromGit('push', base, merge, repo.root), base);
});
