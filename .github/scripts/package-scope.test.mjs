import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, posix } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { decideFromGit, LEFT_IN_FULL_SCOPE, packageScope, packageSideOf, PACKAGE_SCOPE_POLICY } from './package-scope.mjs';
import { repository } from './scope-test-repository.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'package-scope.mjs');
const ROOT = join(HERE, '..', '..');

const added = (path, newMode = '100644') => ({ status: 'A', path, oldMode: '000000', newMode });
const modified = (path, oldMode = '100644', newMode = '100644') => ({ status: 'M', path, oldMode, newMode });
const deleted = (path, oldMode = '100644') => ({ status: 'D', path, oldMode, newMode: '000000' });

// ---------------------------------------------------------------------------------------------
// The rule
// ---------------------------------------------------------------------------------------------

test('a plain file of the web app is on the web side, and a plain file of the API is on the API side', () => {
  for (const path of ['packages/web/src/App.tsx', 'packages/web/src/__tests__/App.test.tsx', 'packages/web/e2e/planner.spec.ts',
    'packages/web/public/favicon.svg', 'packages/web/.env.example', 'packages/web/vite.config.ts', 'packages/web/index.html',
    'packages/web/src/twin/__fixtures__/twin-fixture.ts', 'packages/web/public/.well-known/security.txt', 'packages/web/scripts/stage.mjs',
    // A folder of the web app that only looks like the API is still the web app's.
    'packages/web/packages/api/src/server.ts'])
    assert.equal(packageSideOf(path), 'web', path);
  for (const path of ['packages/api/src/server.ts', 'packages/api/src/__tests__/health.test.ts', 'packages/api/drizzle/0001_start.sql',
    'packages/api/drizzle/meta/_journal.json', 'packages/api/vitest.config.ts', 'packages/api/assets/fonts/sheet.woff2',
    'packages/api/.env.example', 'packages/api/src/routes/plans.ts', 'packages/api/packages/web/src/App.tsx'])
    assert.equal(packageSideOf(path), 'api', path);
});

test('a path outside both packages, or one that only looks like theirs, is on neither side', () => {
  for (const path of [
    // What both sides build on, and what holds the rule itself.
    'packages/types/src/index.ts', 'packages/reconstruction-foundry/src/run.ts', 'tools/twin-forge/src/forge.ts', 'tools/surveyed-rooms/build.py',
    'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json', 'eslint.config.js', 'Dockerfile', '.dockerignore',
    'patches/three.patch', '.railway/watch-patterns.json', '.github/workflows/ci.yml', '.github/scripts/package-scope.mjs',
    'docs/engineering/README.md', 'README.md', 'AGENTS.md', 'new-top-level-file.txt',
    // The folder itself, as a file, a link or a submodule would be.
    'packages/web', 'packages/api', 'packages', 'packages/',
    // Names that begin like a package's, or hold it further down.
    'packages/webx/src/App.tsx', 'packages/web2/src/App.tsx', 'packages/apis/src/server.ts', 'packages/web-old/src/App.tsx',
    'xpackages/web/src/App.tsx', 'tools/packages/web/src/App.tsx', './packages/web/src/App.tsx', '/packages/web/src/App.tsx',
    // Another letter case is another folder.
    'Packages/web/src/App.tsx', 'packages/Web/src/App.tsx', 'packages/WEB/src/App.tsx', 'packages/API/src/server.ts', 'PACKAGES/API/src/server.ts',
    // Not a path git would give.
    'packages//web/src/App.tsx', 'packages/web/', 'packages/web//App.tsx', 'packages/web/src/../../api/src/server.ts', 'packages/web/./App.tsx',
    'packages/api/..', 'packages\\web\\src\\App.tsx', 'packages/web/src/App.tsx\n', ' packages/web/src/App.tsx', '',
  ]) assert.equal(packageSideOf(path), null, JSON.stringify(path));
  for (const notText of [null, undefined, 7, {}, ['packages/web/src/App.tsx']]) assert.equal(packageSideOf(notText), null);
});

test('a path with a name that is not plainly safe is on neither side', () => {
  for (const path of [
    // Characters that are unsafe on Windows, or ambiguous there.
    'packages/web/src/a:b.ts', 'packages/web/src/a*b.ts', 'packages/web/src/a?.ts', 'packages/web/src/a|b.ts', 'packages/web/src/a<b>.ts',
    'packages/web/src/a"b.ts', 'packages/web/src/a\\b.ts', 'packages/web/src/a b.ts', 'packages/web/src /a.ts', 'packages/web/src/a.ts.',
    'packages/web/src./a.ts', 'packages/web/src/ a.ts', 'packages/api/src/a b.ts', 'packages/api/src/a:b.ts',
    // Device names Windows reserves, with or without an extension, in any letter case.
    'packages/web/src/aux.ts', 'packages/web/src/CON', 'packages/web/src/nul.json', 'packages/web/src/prn.notes.ts', 'packages/api/src/com1.ts',
    'packages/api/src/LPT9.ts', 'packages/api/src/aux/a.ts',
    // Control characters, other Unicode forms, a tilde, and a name that starts with a hyphen.
    'packages/web/src/a\u0000b.ts', 'packages/web/src/a\u0007.ts', 'packages/web/src/café.ts', 'packages/web/src/café.ts',
    'packages/web/src/​hidden.ts', 'packages/web/src/-dash.ts', 'packages/api/src/-rf', 'packages/web/src/a~b.ts', 'packages/api/src/~backup.ts',
    // Git's own folder, in any letter case.
    'packages/web/.git/config', 'packages/api/.GIT/hooks/pre-commit', 'packages/web/src/.Git/a.ts',
  ]) assert.equal(packageSideOf(path), null, JSON.stringify(path));
});

test('a git attributes file, or another name for a package\'s manifest, is on neither side', () => {
  // An attributes file changes what a checkout gives of other files (line endings, a filter) and
  // can hide a file from a search, wherever in the package it lies.
  for (const path of ['packages/web/.gitattributes', 'packages/web/public/splats/.gitattributes', 'packages/api/.gitattributes',
    'packages/api/src/.GitAttributes', 'packages/web/src/lib/.GITATTRIBUTES'])
    assert.equal(packageSideOf(path), null, path);
  // pnpm takes package.json5 or package.yaml for a package's manifest as well as package.json.
  for (const path of ['packages/web/package.yaml', 'packages/web/package.json5', 'packages/api/package.yaml', 'packages/api/package.json5',
    'packages/web/Package.YAML', 'packages/api/PACKAGE.JSON5'])
    assert.equal(packageSideOf(path), null, path);
  // Only as those names, and a manifest only at the top of its package.
  for (const [path, side] of [['packages/web/.gitattributes.bak', 'web'], ['packages/web/.gitignore', 'web'], ['packages/api/src/gitattributes.ts', 'api'],
    ['packages/web/scripts/package.yaml', 'web'], ['packages/api/src/package.json5', 'api'], ['packages/web/package.yaml.md', 'web']])
    assert.equal(packageSideOf(path), side, path);
});

test('what the other side\'s jobs read is on neither side, in any letter case, and a name beside it stays on its side', () => {
  for (const [side, lefts] of Object.entries(LEFT_IN_FULL_SCOPE)) {
    assert.ok(lefts.length > 0, side);
    for (const left of lefts) {
      assert.ok(left.startsWith(`packages/${side}/`) && left === left.trim() && !left.includes('//'), `${left}: a path of the ${side} package`);
      const under = left.endsWith('/') ? [left.slice(0, -1), `${left}new-file.ts`, `${left}deeper/still/a.json`] : [left];
      for (const path of under) {
        assert.equal(packageSideOf(path), null, path);
        assert.equal(packageSideOf(`packages/${side}/${path.slice(`packages/${side}/`.length).toUpperCase()}`), null, `${path} in capitals`);
      }
      // The same name as a change row: one such file among a side's own keeps the whole change in full scope.
      const decision = packageScope([modified(`packages/${side}/src/plain.ts`), modified(under.at(-1))]);
      assert.deepEqual({ scope: decision.scope, outside: decision.outside }, { scope: 'full', outside: [modified(under.at(-1))] }, left);
    }
  }
  // A name that only begins like one of them is an ordinary file of its side.
  for (const [path, side] of [['packages/web/package.json.bak', 'web'], ['packages/web/package-notes.json', 'web'],
    ['packages/web/public/splats/receptionist/0_0.sog', 'web'], ['packages/web/public/splats/reception.json', 'web'],
    ['packages/web/src/package.json', 'web'], ['packages/api/emailsx/new.tsx', 'api'], ['packages/api/src/emails/new.tsx', 'api'],
    ['packages/api/src/routes/public-configs.test.ts', 'api'], ['packages/api/src/package.json', 'api']])
    assert.equal(packageSideOf(path), side, path);
});

test('a change is on one side only when every changed file is a plain file of that one package', () => {
  const web = packageScope([modified('packages/web/src/App.tsx'), added('packages/web/src/New.tsx'), deleted('packages/web/src/Old.tsx')]);
  assert.deepEqual(web, { scope: 'web', reason: 'every changed file is a plain file of the web app, or a record beside it', outside: [] });
  const api = packageScope([modified('packages/api/src/server.ts'), added('packages/api/drizzle/0200_new.sql'), deleted('packages/api/src/old.ts')]);
  assert.deepEqual(api, { scope: 'api', reason: 'every changed file is a plain file of the API, or a record beside it', outside: [] });
  // Both sides at once is neither path.
  const both = packageScope([modified('packages/web/src/App.tsx'), modified('packages/api/src/server.ts')]);
  assert.deepEqual(both, { scope: 'full', reason: 'the change touches both the web app and the API', outside: [] });
  // One file anywhere else keeps the change in full scope, and is named.
  for (const elsewhere of ['packages/types/src/index.ts', 'pnpm-lock.yaml', 'package.json', 'Dockerfile', '.github/workflows/ci.yml',
    'docs/engineering/README.md', 'tools/twin-forge/src/forge.ts', 'packages/web/package.json', 'packages/api/package.json']) {
    for (const own of ['packages/web/src/App.tsx', 'packages/api/src/server.ts']) {
      const mixed = packageScope([modified(own), modified(elsewhere)]);
      assert.deepEqual({ scope: mixed.scope, reason: mixed.reason, outside: mixed.outside },
        { scope: 'full', reason: 'the change reaches beyond the plain files of one package', outside: [modified(elsewhere)] }, `${own} + ${elsewhere}`);
    }
  }
});

// A task's own record, and what stands near it by its name or its place and is not one: a name that is not plainly safe, another
// kind of file, a folder deeper, the shared list, a session log, another folder.
const RECORD = 'docs/state/tasks/T-1-a-short-name.md';
const NOT_A_RECORD = ['docs/state/tasks/T-1 a.md', 'docs/state/tasks/T-1:a.md', 'docs/state/tasks/T-1-caf\u00e9.md', 'docs/state/tasks/con.md',
  'docs/state/tasks/notes.md', 'docs/state/tasks/T-1.json', 'docs/state/tasks/older/T-1.md', 'docs/state/tasks/T-.md/page.md',
  'docs/state/T-1.md', 'docs/state/tasks.md', 'docs/sessions/2026-12-01.md', 'docs/engineering/T-1.md',
  '.github/T-1.md', `packages/types/${RECORD}`, `tools/${RECORD}`];

test('a task record beside a change is passed over; a record alone, one that is not plain and any other file are not', () => {
  for (const [own, scope] of [['packages/web/src/App.tsx', 'web'], ['packages/api/src/server.ts', 'api']]) {
    for (const record of [added(RECORD), modified(RECORD), deleted(RECORD)]) {
      assert.equal(packageScope([record, modified(own)]).scope, scope, `${record.status} before ${own}`);
      assert.equal(packageScope([modified(own), record]).scope, scope, `${record.status} after ${own}`);
    }
    // A record that is a link, a submodule or an executable, and every file that is not a record, keep the change in full scope.
    for (const beside of [added(RECORD, '120000'), added(RECORD, '160000'), added(RECORD, '100755'), modified(RECORD, '100644', '120000'),
      { status: 'T', path: RECORD, oldMode: '100644', newMode: '100644' }, ...NOT_A_RECORD.flatMap((path) => [added(path), modified(path)])])
      assert.deepEqual(packageScope([modified(own), beside]).outside, [beside], `${own} + ${JSON.stringify(beside)}`);
    // Beside a record, what the other side's jobs read still counts.
    assert.equal(packageScope([added(RECORD), modified(own), modified(own.replace(/src.*/u, 'package.json'))]).scope, 'full');
  }
  // One inside a package is a file of that package, as it was.
  assert.equal(packageScope([added(`packages/web/${RECORD}`)]).scope, 'web');
  assert.deepEqual(packageScope([modified('packages/web/src/App.tsx'), added(RECORD), modified('packages/api/src/server.ts')]),
    { scope: 'full', reason: 'the change touches both the web app and the API', outside: [] });
  assert.deepEqual(packageScope([added(RECORD), deleted(RECORD.replace('T-1', 'T-2'))]),
    { scope: 'full', reason: 'only task records changed, which is for the record rule to answer', outside: [] });
});

test('a file that is a symlink, a submodule or an executable, or that changes its mode, is full scope on either side', () => {
  for (const path of ['packages/web/src/latest.ts', 'packages/api/src/latest.ts']) {
    for (const change of [
      added(path, '120000'), added(path, '160000'), added(path, '100755'), added(path, '040000'),
      modified(path, '100644', '100755'), modified(path, '100755', '100755'), modified(path, '100755', '100644'),
      modified(path, '120000', '120000'), modified(path, '100644', '120000'), deleted(path, '120000'), deleted(path, '160000'), deleted(path, '100755'),
      // Rows that do not say what git would say for that status.
      { status: 'A', path, oldMode: '100644', newMode: '100644' }, { status: 'D', path, oldMode: '100644', newMode: '100644' },
      { status: 'M', path, oldMode: '000000', newMode: '100644' }, { status: 'M', path }, { status: 'A', path, newMode: '100644' },
    ]) assert.equal(packageScope([change]).scope, 'full', JSON.stringify(change));
  }
});

test('a move across the line, any other kind of change, an empty change and a broken row are all full scope', () => {
  // --no-renames lists a rename as a delete and an add: one end on each side is both sides.
  assert.equal(packageScope([deleted('packages/api/src/shared.ts'), added('packages/web/src/shared.ts')]).scope, 'full');
  assert.equal(packageScope([deleted('packages/types/src/shared.ts'), added('packages/web/src/shared.ts')]).scope, 'full');
  assert.equal(packageScope([deleted('packages/web/src/notes.ts'), added('docs/engineering/notes.md')]).scope, 'full');
  for (const status of ['T', 'R100', 'C75', 'U', 'X', '', 'm'])
    assert.equal(packageScope([{ status, path: 'packages/web/src/App.tsx', oldMode: '100644', newMode: '100644' }]).scope, 'full', status);
  assert.deepEqual(packageScope([]), { scope: 'full', reason: 'no changed files to compare', outside: [] });
  for (const broken of [null, undefined, 'packages/web/src/App.tsx', [null], [{}], [{ status: 'M' }], [{ path: 'packages/web/src/App.tsx' }],
    [modified('packages/web/src/App.tsx'), null]])
    assert.equal(packageScope(broken).scope, 'full', JSON.stringify(broken));
});

test('a long list of files outside one package is cut short in the report, never in the decision', () => {
  const changes = Array.from({ length: 50 }, (_, index) => modified(`packages/types/src/file-${index}.ts`));
  const result = packageScope([modified('packages/web/src/App.tsx'), ...changes]);
  assert.equal(result.scope, 'full');
  assert.equal(result.outside.length, 20);
});

// ---------------------------------------------------------------------------------------------
// The rule on real commits
// ---------------------------------------------------------------------------------------------

const START = { 'packages/web/src/App.tsx': 'export const app = 1;\n', 'packages/web/package.json': '{ "name": "web" }\n',
  'packages/api/src/server.ts': 'export const port = 1;\n', 'packages/api/package.json': '{ "name": "api" }\n',
  'packages/types/src/index.ts': 'export type Plan = 1;\n', 'pnpm-lock.yaml': 'lockfileVersion: 9\n' };
const noGpuRun = () => ({ required: false });

test('git comparison: a change inside one package is on its side; a change in both, or beside anything else, is not', (t) => {
  const repo = repository('package-scope-'); t.after(repo.cleanup);
  const first = repo.commit(START, 'start');
  const web = repo.commit({ 'packages/web/src/App.tsx': 'export const app = 2;\n', 'packages/web/src/__tests__/App.test.tsx': 'test\n' }, 'web');
  const api = repo.commit({ 'packages/api/src/server.ts': 'export const port = 2;\n', 'packages/api/drizzle/0002_more.sql': 'SELECT 1;\n' }, 'api');
  const types = repo.commit({ 'packages/api/src/server.ts': 'export const port = 3;\n', 'packages/types/src/index.ts': 'export type Plan = 2;\n' }, 'api and types');
  const onWeb = decideFromGit(first, web, repo.root);
  assert.deepEqual({ scope: onWeb.scope, changedFiles: onWeb.changedFiles, policy: onWeb.policy, base: onWeb.base, head: onWeb.head },
    { scope: 'web', changedFiles: 2, policy: PACKAGE_SCOPE_POLICY, base: first, head: web });
  const onApi = decideFromGit(web, api, repo.root);
  assert.deepEqual({ scope: onApi.scope, changedFiles: onApi.changedFiles }, { scope: 'api', changedFiles: 2 });
  // Across both commits both packages changed, whatever the last commit alone did.
  const across = decideFromGit(first, api, repo.root);
  assert.deepEqual({ scope: across.scope, reason: across.reason }, { scope: 'full', reason: 'the change touches both the web app and the API' });
  const shared = decideFromGit(api, types, repo.root);
  assert.equal(shared.scope, 'full');
  assert.deepEqual(shared.outside, [modified('packages/types/src/index.ts')]);
  // A deleted file is still a change of its package, and the lockfile beside it is not.
  repo.git('rm', '--quiet', 'packages/web/src/__tests__/App.test.tsx');
  const removed = repo.commit({}, 'a web test removed');
  assert.equal(decideFromGit(types, removed, repo.root).scope, 'web');
  const locked = repo.commit({ 'packages/web/src/App.tsx': 'export const app = 3;\n', 'pnpm-lock.yaml': 'lockfileVersion: 10\n' }, 'web and the lockfile');
  assert.deepEqual(decideFromGit(removed, locked, repo.root).outside, [modified('pnpm-lock.yaml')]);
  // A task's record beside the change keeps it on its side, and is counted; alone it is on neither.
  const recorded = repo.commit({ 'packages/web/src/App.tsx': 'export const app = 4;\n', [RECORD]: '# T-1\n' }, 'web and its record');
  const besideWeb = decideFromGit(locked, recorded, repo.root);
  assert.deepEqual({ scope: besideWeb.scope, changedFiles: besideWeb.changedFiles }, { scope: 'web', changedFiles: 2 });
  const recordedApi = repo.commit({ 'packages/api/src/server.ts': 'export const port = 4;\n', [RECORD]: '# T-1, done\n' }, 'api and its record');
  const besideApi = decideFromGit(recorded, recordedApi, repo.root);
  assert.deepEqual({ scope: besideApi.scope, changedFiles: besideApi.changedFiles, gpu: besideApi.gpu.required }, { scope: 'api', changedFiles: 2, gpu: false });
  const recordAlone = repo.commit({ [RECORD]: '# T-1, closed\n' }, 'the record alone');
  assert.equal(decideFromGit(recordedApi, recordAlone, repo.root).scope, 'full');
  // Each package's manifest is read by every job's install, so a change to it alone is full scope.
  const manifest = repo.commit({ 'packages/web/package.json': '{ "name": "web", "scripts": {} }\n' }, 'the web manifest');
  assert.deepEqual(decideFromGit(recordAlone, manifest, repo.root).outside, [modified('packages/web/package.json')]);
});

test('git comparison: a file moved across the line, or into a package from outside, keeps the change in full scope', (t) => {
  const repo = repository('package-scope-'); t.after(repo.cleanup);
  let before = repo.commit({ ...START, 'packages/api/src/shared.ts': 'the same words\n'.repeat(20), 'packages/types/src/moved.ts': 'other words\n'.repeat(20) }, 'start');
  repo.git('mv', 'packages/api/src/shared.ts', 'packages/web/src/shared.ts');
  let head = repo.commit({}, 'from the API into the web app');
  const across = decideFromGit(before, head, repo.root);
  assert.deepEqual({ scope: across.scope, reason: across.reason }, { scope: 'full', reason: 'the change touches both the web app and the API' });
  before = head;
  repo.git('mv', 'packages/types/src/moved.ts', 'packages/web/src/moved.ts');
  head = repo.commit({}, 'from the shared types into the web app');
  const inward = decideFromGit(before, head, repo.root);
  assert.equal(inward.scope, 'full');
  assert.deepEqual(inward.outside, [deleted('packages/types/src/moved.ts')]);
  // A move inside one package is that package's own business.
  before = head;
  repo.git('mv', 'packages/web/src/moved.ts', 'packages/web/src/lib-moved.ts');
  head = repo.commit({}, 'inside the web app');
  assert.equal(decideFromGit(before, head, repo.root).scope, 'web');
});

test('git comparison: a symlink, a submodule, an executable, an unsafe name or a letter-case twin in a package is full scope', (t) => {
  const repo = repository('package-scope-'); t.after(repo.cleanup);
  let before = repo.commit(START, 'start');
  for (const [mode, path] of [
    ['120000', 'packages/web/src/latest.ts'], ['160000', 'packages/web/vendor'], ['100755', 'packages/web/scripts/run.sh'],
    ['120000', 'packages/api/src/latest.ts'], ['160000', 'packages/api/vendor'], ['100755', 'packages/api/scripts/run.sh'],
    ['100644', 'packages/web/src/notes:draft.ts'], ['100644', 'packages/web/src/aux.ts'], ['100644', 'packages/web/src /a.ts'],
    ['100644', 'packages/web/src./a.ts'], ['100644', 'packages/api/src/café.ts'], ['100644', 'packages/api/src/-rf'],
    // What the other side reads, under a name that differs only in letter case.
    ['100644', 'packages/web/Package.json'], ['100644', 'packages/web/public/splats/Reception/new.sog'], ['100644', 'packages/api/PACKAGE.JSON'],
    ['100644', 'packages/api/Emails/new.tsx'],
    // An attributes file beside the files the other side reads, and a second manifest.
    ['100644', 'packages/web/public/splats/.gitattributes'], ['100644', 'packages/api/.gitattributes'], ['100644', 'packages/web/package.yaml'],
    // Another letter case of the package folder is another folder.
    ['100644', 'packages/Web/src/App.tsx'], ['100644', 'Packages/api/src/server.ts'],
  ]) {
    const head = repo.commitEntry(mode, path, `adds ${path}`);
    const result = decideFromGit(before, head, repo.root, noGpuRun);
    assert.deepEqual({ scope: result.scope, changedFiles: result.changedFiles, reason: result.reason },
      { scope: 'full', changedFiles: 1, reason: 'the change reaches beyond the plain files of one package' }, `${mode} ${path}`);
    before = head;
  }
  // The control: the same route into the tree, an ordinary file with an ordinary name, on each side.
  const plainWeb = repo.commitEntry('100644', 'packages/web/src/__tests__/plain.test.ts', 'adds a plain web file');
  assert.equal(decideFromGit(before, plainWeb, repo.root).scope, 'web');
  const plainApi = repo.commitEntry('100644', 'packages/api/src/__tests__/plain.test.ts', 'adds a plain API file');
  assert.equal(decideFromGit(plainWeb, plainApi, repo.root).scope, 'api');
  // An ordinary file that becomes executable is a mode change, not an edit of its package.
  const blob = repo.git('rev-parse', 'HEAD:packages/api/src/__tests__/plain.test.ts');
  repo.git('update-index', '--cacheinfo', `100755,${blob},packages/api/src/__tests__/plain.test.ts`);
  repo.git('commit', '--quiet', '-m', 'made executable');
  const executable = decideFromGit(plainApi, repo.git('rev-parse', 'HEAD'), repo.root);
  assert.equal(executable.scope, 'full');
  assert.deepEqual(executable.outside, [modified('packages/api/src/__tests__/plain.test.ts', '100644', '100755')]);
});

test('git comparison: a package folder replaced by a link is full scope', (t) => {
  const repo = repository('package-scope-'); t.after(repo.cleanup);
  const before = repo.commit(START, 'start');
  repo.git('rm', '--quiet', '-r', 'packages/web');
  const head = repo.commitEntry('120000', 'packages/web', 'the web app becomes a link');
  const result = decideFromGit(before, head, repo.root);
  assert.equal(result.scope, 'full');
  assert.ok(result.outside.some((change) => change.path === 'packages/web' && change.newMode === '120000'), JSON.stringify(result.outside));
});

test('git comparison: a missing, zero or unknown base, an unknown head and an unchanged tree are all full scope', (t) => {
  const repo = repository('package-scope-'); t.after(repo.cleanup);
  const head = repo.commit({ 'packages/web/src/App.tsx': 'export const app = 1;\n' }, 'web');
  for (const base of ['', '0'.repeat(40), 'f'.repeat(40), 'not-a-commit', 'HEAD', null, undefined]) {
    const result = decideFromGit(base, head, repo.root);
    assert.deepEqual({ scope: result.scope, reason: result.reason }, { scope: 'full', reason: 'no comparable base commit' }, String(base));
  }
  assert.equal(decideFromGit(head, 'e'.repeat(40), repo.root).reason, 'head is not an existing full commit');
  assert.equal(decideFromGit(head, 'HEAD', repo.root).reason, 'head is not an existing full commit');
  const empty = repo.commit({}, 'nothing changed');
  const unchanged = decideFromGit(head, empty, repo.root);
  assert.deepEqual({ scope: unchanged.scope, reason: unchanged.reason }, { scope: 'full', reason: 'no changed files to compare' });
});

test('git comparison: an API change takes its path only when the GPU scope rule asks for no GPU run', (t) => {
  const repo = repository('package-scope-'); t.after(repo.cleanup);
  const first = repo.commit(START, 'start');
  const plain = repo.commit({ 'packages/api/src/server.ts': 'export const port = 2;\n' }, 'an API change');
  // The real GPU scope rule on a plain API change: no GPU run, so the API path. On that path no
  // other job keeps what the GPU scope rule said, so the decision carries it.
  const onApiPath = decideFromGit(first, plain, repo.root);
  assert.equal(onApiPath.scope, 'api');
  assert.deepEqual({ required: onApiPath.gpu.required, reasons: onApiPath.gpu.reasons, policy: typeof onApiPath.gpu.policy }, { required: false, reasons: [], policy: 'string' });
  // The one way an API file is in GPU scope today is a shader's file ending; the real rule says so, and the path is refused.
  const shader = repo.commit({ 'packages/api/src/services/sky/fog.glsl': 'void main() {}\n' }, 'a shader in the API');
  const inGpuScope = decideFromGit(plain, shader, repo.root);
  assert.deepEqual({ scope: inGpuScope.scope, reason: inGpuScope.reason, changedFiles: inGpuScope.changedFiles },
    { scope: 'full', reason: 'the GPU scope rule asks for the GPU run, which only the browser release gate reads', changedFiles: 1 });
  // Whatever the GPU scope rule comes to say, only a plain "not required" lets the API path stand.
  const asked = [];
  const stands = decideFromGit(first, plain, repo.root, (base, head, cwd) => { asked.push([base, head, cwd]); return { required: false }; });
  assert.equal(stands.scope, 'api');
  assert.deepEqual(asked, [[first, plain, repo.root]]);
  assert.deepEqual(stands.gpu, { policy: null, required: false, reasons: [] });
  const said = decideFromGit(first, plain, repo.root, () => ({ required: false, policy: 'a-policy', reasons: ['kept as given'], other: 'left out' }));
  assert.deepEqual(said.gpu, { policy: 'a-policy', required: false, reasons: ['kept as given'] });
  // A refusal says why in its reason, and carries no answer that could be read as a yes.
  assert.equal('gpu' in inGpuScope, false);
  for (const answer of [{ required: true }, { required: 'false' }, { required: null }, {}, null, undefined, false, 'false'])
    assert.equal(decideFromGit(first, plain, repo.root, () => answer).scope, 'full', JSON.stringify(answer));
  const broken = decideFromGit(first, plain, repo.root, () => { throw new Error('no answer'); });
  assert.deepEqual({ scope: broken.scope, reason: broken.reason }, { scope: 'full', reason: 'the GPU scope rule could not decide: no answer' });
  // The web path does not ask: its browser jobs and the release gate all run, GPU run included.
  const twin = repo.commit({ 'packages/web/src/twin/tour.ts': 'export const tour = 1;\n' }, 'the tour');
  const onWebPath = decideFromGit(shader, twin, repo.root, () => { throw new Error('not asked'); });
  assert.deepEqual({ scope: onWebPath.scope, gpu: 'gpu' in onWebPath }, { scope: 'web', gpu: false });
});

function runScript(args, cwd, script = SCRIPT) {
  const outputDir = mkdtempSync(join(tmpdir(), 'package-scope-output-'));
  const outputFile = join(outputDir, 'github-output');
  writeFileSync(outputFile, '');
  const result = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: outputFile } });
  const output = readFileSync(outputFile, 'utf8');
  rmSync(outputDir, { recursive: true, force: true });
  return { status: result.status, stdout: result.stdout, output };
}

test('the command writes its decision for the workflow and never fails the job', (t) => {
  const repo = repository('package-scope-'); t.after(repo.cleanup);
  const before = repo.commit(START, 'start');
  const web = repo.commit({ 'packages/web/src/App.tsx': 'export const app = 2;\n' }, 'web');
  const api = repo.commit({ 'packages/api/src/server.ts': 'export const port = 2;\n' }, 'api');
  const types = repo.commit({ 'packages/types/src/index.ts': 'export type Plan = 2;\n' }, 'types');

  const onWeb = runScript(['--base', before, '--head', web], repo.root);
  assert.deepEqual({ status: onWeb.status, output: onWeb.output }, { status: 0, output: 'package_scope=web\n' });
  assert.equal(JSON.parse(onWeb.stdout).scope, 'web');
  const onApi = runScript(['--base', web, '--head', api], repo.root);
  assert.deepEqual({ status: onApi.status, output: onApi.output }, { status: 0, output: 'package_scope=api\n' });
  // The job's log shows that the GPU scope rule was asked and what it said.
  assert.deepEqual({ scope: JSON.parse(onApi.stdout).scope, gpuRequired: JSON.parse(onApi.stdout).gpu.required }, { scope: 'api', gpuRequired: false });
  for (const [base, head] of [[api, types], [before, api], [before, types]]) {
    const full = runScript(['--base', base, '--head', head], repo.root);
    assert.deepEqual({ status: full.status, output: full.output }, { status: 0, output: 'package_scope=full\n' });
  }
  // An empty base is what the workflow passes when it found none.
  const noBase = runScript(['--base', '', '--head', web], repo.root);
  assert.deepEqual({ status: noBase.status, output: noBase.output }, { status: 0, output: 'package_scope=full\n' });

  for (const bad of [[], ['--base', before], ['--base', before, '--head'], ['--base', before, '--base', before, '--head', web],
    ['--base', before, '--head', web, '--event', 'push'], ['--event', 'push', '--before', before, '--head', web]]) {
    const refused = runScript(bad, repo.root);
    assert.deepEqual({ status: refused.status, output: refused.output }, { status: 0, output: 'package_scope=full\n' }, JSON.stringify(bad));
    assert.match(refused.stdout, /^::warning::Package scope could not be decided, so every job runs/u);
  }

  // Started through a linked folder, the command still decides (node names the main module by
  // its real path). A junction needs no privilege on Windows; elsewhere this is a symlink.
  const links = mkdtempSync(join(tmpdir(), 'package-scope-link-')); t.after(() => rmSync(links, { recursive: true, force: true }));
  const linked = join(links, 'scripts');
  symlinkSync(dirname(SCRIPT), linked, 'junction');
  const throughLink = runScript(['--base', before, '--head', web], repo.root, join(linked, basename(SCRIPT)));
  assert.deepEqual({ status: throughLink.status, output: throughLink.output }, { status: 0, output: 'package_scope=web\n' });
});

// ---------------------------------------------------------------------------------------------
// What the two paths rest on: no skipped job reads what the change can touch
// ---------------------------------------------------------------------------------------------

// A web-only pull request skips the API's jobs, and an API-only one skips the web app's tests,
// the browser shards, the GPU scope job and the browser release gate. That is safe only while
// the skipped jobs read nothing in the package that changed, beyond what LEFT_IN_FULL_SCOPE
// keeps out of both paths. The two packages do not import each other, but a test or a script
// can read any file. So a line in one package that could be a read of the other is refused here
// until someone has looked at it: a line that names the other package (by its folder, by its
// package name, as a path segment by itself, at the start of a quoted path, or at the end of a
// relative path that climbs to it, whatever but more of a name follows it), names the packages
// folder (in quotes by itself, at the end of a quoted path, or before a name that a glob or a
// pattern cuts short or stands in for: one of `* ? [ { $ ( + @ ! %` straight after the slash or
// after the first letters of a name, as in `packages/a*`, `packages/.+` or `packages/\w+`),
// globs upward out of its folder in the same way (with one of `* ? [ { ( + @ ! %`), names git as a
// program (the form below says after and before which characters), or asks git for its tracked
// files or the top of the repository. The Dockerfile is searched with the API, whose image it
// builds.
// Nothing else is searched: a read made by a file outside the two packages that a skipped job
// runs would not be found.
//
// The web app has a folder of its own named `api`, and imports it by relative path in a
// thousand places. An import is resolved from the file that holds it, so each such line is
// resolved here, and only one that leaves the web app is kept.
//
// package-scope.known-reads.json lists the lines that have been looked at, by their own words.
// A file whose lines are a real read names what it reads (`reads`), and every such path must be
// in LEFT_IN_FULL_SCOPE; a file whose lines read nothing says why. A line that is new, or whose
// words have changed, is not on the list, and a listed line that has gone must come off it.
// Comment lines are not searched, and nor is markdown: prose is not a check.
//
// A search cannot find a walk that names nothing, a path put together from parts it does not
// know, or git started under another name (a variable, a library that wraps it). Review holds
// those. What the jobs really open was also measured once on the hosted
// runners (T-868's record says how); this search is what keeps it true.
const OTHER = Object.freeze({ web: 'api', api: 'web' });
const SEARCHED = Object.freeze({ web: ['packages/web'], api: ['packages/api', 'Dockerfile'] });
const QUOTES = '"\'`';
const QUOTE = `[${QUOTES}]`;
const AFTER_NAME = '([^A-Za-z0-9_-]|$)';
// What stands for a name, or cuts one short, in a glob or a format string: under the packages
// folder, and after a climb. The dollar of a template stands after a climb in bundled code that
// reads nothing, deep in its string, so after a climb it is found only where the climb opens a
// quoted string (the last named form). Each list is the inside of a bracket, for the search's
// forms and for what a listed line may name alike: whether what is found could be a package's
// name is `couldBeName`'s to say. Deeper in a path a name is cut short by these, or by a
// backslash or a bar.
const GLOB_UNDER_PACKAGES = '*{$([?+@!%', GLOB_AFTER_A_CLIMB = '*{([?+@!%', CUTS_A_NAME = `${GLOB_UNDER_PACKAGES}\\|`;
const namedForms = (other) => [
  String.raw`packages[\\/]+(\.[\\/]+)*${other}${AFTER_NAME}`, // the other package, by its folder, also through `./`
  `@omnitwin/${other}${AFTER_NAME}`, // the other package, by its name
  `${QUOTE}${other}${QUOTE}`, // its folder as a path segment by itself
  `${QUOTE}${other}[\\\\/]`, // its folder at the start of a quoted path
  `${QUOTE}packages[\\\\/]*${QUOTE}`, // the packages folder as a path segment by itself
  `[\\\\/]packages[\\\\/]*${QUOTE}`, // a path that ends at the packages folder
  // a glob or a pattern under the packages folder: one of these characters straight after the slash, or after the
  // first letters of a name (the folder itself, not one whose name only ends in the word)
  String.raw`(^|[^A-Za-z0-9_-])packages[\\/]+(\.[\\/]+)*[A-Za-z0-9._-]*[${GLOB_UNDER_PACKAGES}]`,
  // a glob that climbs out of its folder, in the same way, also through `./`
  String.raw`\.\.[\\/]+(\.[\\/]+)*[A-Za-z0-9_-]*[${GLOB_AFTER_A_CLIMB}]`,
  // a template or shell hole after a climb that opens a quoted string
  String.raw`${QUOTE}(\.{1,2}[\\/]+)*\.\.[\\/]+(\.[\\/]+)*[A-Za-z0-9_-]*\$`,
  // git named as a program, whatever is asked of it. Before it: the start of its line (also one
  // written `\n` in a string), a space, one of `; & | = ( [`, a quote or a slash. It is `git`,
  // `git.exe` or `git.cmd`. After it: a space, a quote (escaped or not), one of `; ) > | & , ]`,
  // or the end of the line. So prose that names git as a word is found too, and a person says
  // that it is prose. (In the bracket below `=` must not follow `[`, which would open a class of its own.)
  `(^|[[:space:];&|=([]|\\\\n|${QUOTE}|[\\\\/])git(\\.(exe|cmd))?\\\\?(${QUOTE}|[[:space:];)>|&,]|]|$)`,
  'ls-files|ls-tree|show-toplevel|show-cdup|git[^A-Za-z0-9]+grep', // git asked for its tracked files, or for the top of the repository
].join('|');
const climbForm = (other) => String.raw`\.\.[\\/]+(\.[\\/]+)*${other}([^A-Za-z0-9._-]|$)`; // a relative path that climbs to it, also through `./`, with nothing after it that continues its name
const KNOWN_READS = JSON.parse(readFileSync(join(HERE, 'package-scope.known-reads.json'), 'utf8')).files;

const SCRIPT_FILE = /\.(?:[cm]?js|jsx|[cm]?ts|tsx)$/u;
// Where a hash opens a comment: YAML, shell, Python, TOML, the Dockerfile, and env, ignore and npmrc files.
const HASH_COMMENT_FILE = /(?:^|\/)(?:Dockerfile[^/]*|\.env[^/]*|\.[^/]*ignore|\.npmrc)$|\.(?:ya?ml|sh|bash|py|toml)$/u;

/** Whether the text holds nothing after the first `close` at or past `from`, or never closes. */
const nothingAfter = (text, close, from) => { const at = text.indexOf(close, from); return at === -1 || text.slice(at + close.length).trim() === ''; };

/**
 * A line that is a comment from its first character and holds no code after it. `above` gives
 * the lines of the file before this one, nearest first, each without the space around it.
 *
 * - `//` to the end of the line.
 * - A block comment or an HTML comment that opens the line, unless code follows its close on
 *   the same line.
 * - A line that opens with a star, only where the star-led lines above it run back to a line
 *   that opens a block comment, none of them closes it, and no code follows a close on this
 *   line. A star-led line anywhere else (in a template string, say) is code. The rule reads
 *   lines, not the language: a template string that holds its own `/*` line above star-led
 *   lines is still taken for a comment.
 * - Two dashes, in SQL only: elsewhere they continue a command.
 * - A hash, in the files where a hash opens a comment. In JavaScript and TypeScript it opens a
 *   private field, so there it counts only as `#!`, by itself or before a space; in any other
 *   file (a stylesheet's `#id` rule) the line is code.
 */
function isCommentLine(path, text, above = () => []) {
  if (text.startsWith('//')) return true;
  if (text.startsWith('/*')) return nothingAfter(text, '*/', 2);
  if (text.startsWith('<!--')) return nothingAfter(text, '-->', 4);
  if (/^\*(?:[\s/]|$)/u.test(text)) {
    if (!nothingAfter(text, '*/', 0)) return false;
    for (const line of above()) {
      if (line.startsWith('/*')) return !line.includes('*/', 2);
      if (!/^\*(?:[\s/]|$)/u.test(line) || line.includes('*/')) return false;
    }
    return false;
  }
  if (text.startsWith('#')) return SCRIPT_FILE.test(path) ? /^#(?:!|\s|$)/u.test(text) : HASH_COMMENT_FILE.test(path);
  return path.endsWith('.sql') && /^--(?:\s|$)/u.test(text);
}

/** What of the tracked tree the search reads under `paths`: every file but markdown, which is prose. */
const searchPathspec = (paths) => ['--', ...paths, ':(exclude,glob)**/*.md'];
// Words no file holds: asked for the files WITHOUT them, git names every file it reads as text.
const WORDS_NO_FILE_HOLDS = ['no', 'file', 'holds', 'this', 'line', '7f3a9c'].join('-');

/**
 * The one call the search makes of git: the tracked text files under `paths` (`-I` passes binary
 * files over), their names ended by a zero byte. With a pattern it answers the lines that match;
 * with none, the names of the files it reads, asked as the files WITHOUT (`-L`) words that no
 * file holds. The two differ by that one flag and the words asked for, so that a folder or a
 * kind of file left out of this call, or a limit on its depth, also shows in the test that holds
 * what the search reads to the tracked tree. A limit on how many lines of a file it answers
 * would not show there, and nor would anything done to the lines after this call.
 */
function searchGit(cwd, paths, pattern) {
  const ask = pattern === undefined ? ['-L', '-e', WORDS_NO_FILE_HOLDS] : ['-e', pattern];
  return spawnSync('git', ['grep', '-I', '-z', '-n', '-E', ...ask, ...searchPathspec(paths)], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

/** The lines of the tracked files under `paths` (markdown left out) that match `pattern`, as `{ path, line, text }`. */
function grep(cwd, pattern, paths) {
  const listed = searchGit(cwd, paths, pattern);
  // git grep answers 1 when nothing matches, and anything above that is a failure to search.
  assert.ok(listed.status === 0 || (listed.status === 1 && listed.stdout === ''), `git grep failed: ${listed.stderr}`);
  const rows = [];
  for (const row of listed.stdout.split('\n')) {
    if (row === '') continue;
    const [path, number, ...rest] = row.split('\u0000');
    assert.ok(path && /^[1-9]\d*$/u.test(number ?? ''), `unexpected git grep line: ${JSON.stringify(row)}`);
    rows.push({ path, line: Number(number), text: rest.join('\u0000').trim() });
  }
  return rows;
}

// What stands before the specifier of an import, a re-export, a dynamic import, a require or one of Vitest's module mocks.
const IMPORTER = /(?:\bfrom|\bimport|\bimport\s*\(|\brequire\s*\(|\bvi\.(?:mock|doMock|unmock|doUnmock|importActual|importMock)\s*(?:<.*>)?\s*\()\s*$/u;

/**
 * Whether every relative path on the line that climbs to a folder named `other` is the
 * specifier of an import that resolves inside the line's own package: the web app's own `api`
 * folder, say. Anything else that climbs (a path handed to a file read, an import that leaves
 * the package) is not.
 */
function climbsOnlyInsideOwnPackage(side, other, { path, text }) {
  const own = `packages/${side}/`;
  const climbs = [...text.matchAll(new RegExp(`([${QUOTES}])((?:\\.{1,2}[\\\\/]+)*\\.\\.[\\\\/]+(?:\\.[\\\\/]+)*${other}(?:[\\\\/][^${QUOTES}]*)?)\\1`, 'gu'))];
  if (climbs.length === 0 || !path.startsWith(own)) return false;
  // A climb the pattern above did not take whole (one with no closing quote on the line, say) is left for a person.
  if (climbs.length !== [...text.matchAll(new RegExp(`\\.\\.[\\\\/]+(?:\\.[\\\\/]+)*${other}(?:[^A-Za-z0-9._-]|$)`, 'gu'))].length) return false;
  return climbs.every((climb) => IMPORTER.test(text.slice(0, climb.index))
    && posix.normalize(posix.join(posix.dirname(path), climb[2].replaceAll('\\', '/'))).startsWith(own));
}

/**
 * Every line of one side's files that could be a read of the other package, outside a comment:
 * a map from path to `{ line, text }` rows, the text without the space around it.
 */
function crossReadCandidates(cwd, side) {
  const other = OTHER[side];
  const named = grep(cwd, namedForms(other), SEARCHED[side]);
  const namedAt = new Set(named.map(({ path, line }) => `${path}\u0000${line}`));
  const climbing = grep(cwd, climbForm(other), SEARCHED[side])
    .filter((row) => !namedAt.has(`${row.path}\u0000${row.line}`) && !climbsOnlyInsideOwnPackage(side, other, row));
  // The lines of a file above one of its lines, nearest first: read only for a line that opens with a star.
  const files = new Map();
  const above = (path, line) => () => {
    if (!files.has(path)) files.set(path, readFileSync(join(cwd, path), 'utf8').split('\n').map((row) => row.trim()));
    return files.get(path).slice(0, line - 1).reverse();
  };
  const found = new Map();
  for (const { path, line, text } of [...named, ...climbing].sort((a, b) => (a.path === b.path ? a.line - b.line : a.path < b.path ? -1 : 1))) {
    if (isCommentLine(path, text, above(path, line))) continue;
    found.set(path, [...(found.get(path) ?? []), { line, text }]);
  }
  return found;
}

/**
 * The found lines that nobody has looked at, as `path:line: text`. A listed line passes one
 * found line with its words: where the words stand twice, the list must hold them twice.
 */
function unreviewedCandidates(found, known = KNOWN_READS) {
  const unreviewed = [];
  for (const [path, lines] of found) {
    const looked = [...(known[path]?.lines ?? [])];
    for (const { line, text } of lines) {
      const at = looked.indexOf(text);
      if (at === -1) unreviewed.push(`${path}:${line}: ${text}`);
      else looked.splice(at, 1);
    }
  }
  return unreviewed;
}

/** The listed lines that are no longer found in their files, as `path: text`. */
function goneCandidates(found, known = KNOWN_READS) {
  const gone = [];
  for (const [path, entry] of Object.entries(known)) {
    const present = (found.get(path) ?? []).map(({ text }) => text);
    for (const text of entry.lines) {
      const at = present.indexOf(text);
      if (at === -1) gone.push(`${path}: ${text}`);
      else present.splice(at, 1);
    }
  }
  return gone;
}

const linesOf = (found) => Object.fromEntries([...found].sort().map(([path, lines]) => [path, lines.map(({ line }) => line)]));

test('the search finds the ways one package could read the other, and leaves out comments, markdown and a package\'s own folders', (t) => {
  const repo = repository('package-readers-'); t.after(repo.cleanup);
  repo.commit({
    // The web app reading the API: a path from the working folder, a path from the file, and an import that leaves the package.
    'packages/web/src/__tests__/guard.test.ts': 'const policy = readFileSync(resolve("../api/src/policy.ts"), "utf8");\n// see packages/api/src/policy.ts\n',
    'packages/web/src/pages/__tests__/sheet.test.tsx': 'const sheet = readFileSync(resolve(import.meta.dirname, "../../../../api/src/__tests__/fixtures/sheet.json"), "utf8");\n',
    'packages/web/src/pages/__tests__/far.test.ts': 'import { route } from "../../../../api/src/routes/plans.js";\nimport { near } from "../../api/client.js";\n',
    // The web app's own `api` folder, imported in every way an import is written: not a read of the API.
    'packages/web/src/pages/Desk.tsx': 'import { get } from "../api/client.js";\nexport { post } from "../api/client.js";\nvi.mock("../api/client.js");\n'
      + 'const actual = await vi.importActual<typeof import("../api/client.js")>("../api/client.js");\nconst lazy = () => import("../api/lazy.js");\n'
      + 'const old = require("../api/old.cjs");\n',
    // The same folder handed to anything but an import is looked at: the path may be read from another folder.
    'packages/web/src/pages/Loose.tsx': 'const text = readFileSync("../api/client.ts", "utf8");\nconst both = [import("../api/lazy.js"), load("../api/raw.txt")];\n',
    // The packages folder walked or globbed, a glob that climbs, and git asked for every file.
    'packages/web/scripts/walk.mjs': 'for (const name of readdirSync(join(root, "packages"))) check(name);\nconst sources = globSync("packages/*/src/**/*.ts");\n'
      + 'const tracked = execFileSync("git", ["ls-files"]);\nconst manifests = globSync("../*/package.json");\nconst top = execSync("git rev-parse --show-toplevel");\n',
    // A path built from its segments, the package by its name, and a word that is only a word.
    'packages/web/scripts/segments.mjs': 'const emails = join(root, "packages", "api", "emails");\n',
    'packages/web/src/lib/names.ts': 'import type { Plan } from "@omnitwin/api";\nexport const source = "api";\nexport const apiUrl = "/api/plans";\nexport const rapid = "rapid";\n'
      + 'import type { Types } from "@omnitwin/api-types";\n',
    // The other folder at the start of a quoted path, beside the climb that reaches it; a path that ends at the
    // packages folder; and git asked in other words.
    'packages/web/scripts/joined.mjs': 'const server = resolve(import.meta.dirname, "../../..", "api/src/server.ts");\nconst all = readdirSync(resolve("../../packages"));\n'
      + 'const tree = execFileSync("git", ["ls-tree", "-r", "--name-only", "HEAD"]);\nconst hits = execFileSync("git", ["grep", "-l", "plans", ":/"]);\n'
      + 'const up = execSync("git rev-parse --show-cdup");\nconst own = join(here, "apiary/src");\n'
      + 'const changed = execFileSync("git", ["-C", root, "diff", "--name-only", "HEAD~1"]);\nconst digit = "digit";\n',
    // Git started through a shell string or by its path, beside words that only hold its letters.
    'packages/web/scripts/shell.mjs': 'const changed = execSync("git diff --name-only HEAD~1", { encoding: "utf8" });\nconst dirty = execSync(`git status --porcelain`);\n'
      + 'const shown = execFileSync("/usr/bin/git", ["show", "HEAD:x"]);\nconst packed = execSync("git archive HEAD packages | tar -x -C out");\n'
      + 'const hub = "github";\nconst host = "git@example.test:repo.git";\nconst folder = join(root, ".git");\nconst plus = "git+https://example.test/repo";\n',
    // A glob or a pattern under the packages folder, or one that climbs, written with a bracket or a question mark.
    'packages/web/scripts/brackets.mjs': 'const sources = globSync("packages/[wa]*/src");\nconst inPackage = /^packages\\/[^/]+\\/src\\//u;\n'
      + 'const one = globSync("packages/?eb/src/*.ts");\nconst up = globSync("../?pi/src/*.ts");\nconst upSet = globSync("../[a-z]pi/src/*.ts");\n',
    // Extended globs, and patterns written with a dot or a class and a repeat, under the packages folder or climbing.
    'packages/web/scripts/patterns.mjs': 'const either = globSync("packages/+(web|api)/src");\nconst notTypes = globSync("packages/!(types)/src");\nconst at = globSync("packages/@(web)/src");\n'
      + 'const anySrc = /^packages\\/.+\\/src\\//u;\nconst word = /^packages\\/\\w+\\//u;\nconst made = new RegExp("^packages/.*/src/");\nconst nonSpace = /packages\\/\\S+/u;\n'
      + 'const upNot = globSync("../!(web)/**");\nconst upPlus = globSync("../+(api|types)/src");\nconst upAt = globSync("../@(api)/src");\n',
    // Git asked for its files or the top of the repository where git itself is not named in quotes.
    'packages/web/scripts/wrapped.mjs': 'const tracked = run(GIT, ["ls-files"]);\nconst tree = run(GIT, ["ls-tree", "-r", "HEAD"]);\nconst top = run(GIT, ["rev-parse", "--show-toplevel"]);\n'
      + 'const up = run(GIT, ["rev-parse", "--show-cdup"]);\nconst hits = await $`${git} grep -l plans`;\n',
    // Git as a word of a command with no quote before it, by a path with a space in it, as git.exe, behind an
    // escaped quote, at the end of its line, and before a tab. Prose that names it as a word is found too (a
    // person says it is prose); a word that only holds its letters is not.
    'packages/web/scripts/words.mjs': 'const moved = execSync("cd .. && git diff --name-only");\nconst piped = execSync("cat patch|git apply");\nconst sub = execSync("echo $(git rev-parse HEAD)");\n'
      + 'const win = execFileSync("/opt/version control/bin/git.exe", ["status"]);\nconst quoted = execSync("\\"/usr/bin/git\\" status");\nconst broken = execSync(`git\n  status`);\n'
      + 'const tabbed = execSync("git\tlog -1");\nconst said = "unknown (git could not say)";\nconst legit = "legit";\nconst suffix = "x.git";\nconst help = "then git will refuse";\n'
      + 'const semi = execSync("cd ..;git status");\nconst amp = execSync("true&&git status");\n'
      // Git after an opening bracket or a line end written out, and before the characters that end a word of a command.
      + 'const group = execSync("(git diff --name-only)");\nconst which = execSync("which git; true");\nconst found = execSync("command -v git>/dev/null");\n'
      + 'const inner = execSync("echo $(command -v git)");\nconst lines = execSync("cd ..\\ngit diff");\nconst piped2 = execSync("which git|head -1");\n'
      + 'const back = execSync("which git&");\nconst no = "(legit)";\nconst cmd = execSync("git.cmd diff");\nconst hub = "x=github";\nconst tool = execFileSync("tools/git.cmd", ["diff"]);\n',
    // The same in a shell script and a YAML file, where a command stands without quotes.
    'packages/web/scripts/release.sh': '#!/bin/sh\ngit diff --name-only HEAD~1\nchanged=$(git status --porcelain)\n/usr/bin/git fetch\n# git log\necho digit\n'
      + 'if true; then\n\tgit pull\nfi\ndiff <(git show HEAD:x) y\nGIT=git\n$GIT diff --name-only\nG=git; export G\n',
    'packages/web/config/hooks.yml': 'run: git diff --stat\n# git log\ncommand: [git, diff]\nargs: [diff, git]\n',
    // A glob after the first letters of a name, under the packages folder or climbing; a class with a repeat; and
    // beside them a folder that only ends in the word, and a glob in a folder of the file's own package.
    'packages/web/scripts/partial.mjs': 'const a = globSync("packages/a*/src/**/*.ts");\nconst b = globSync("packages/ap?/src");\nconst c = globSync("packages/a[p]i/src");\n'
      + 'const up = globSync("../a*/package.json");\nconst upq = globSync("../ap?/src/*.ts");\nconst far = globSync("../../packages/a*/src");\n'
      + 'const letters = /^packages\\/\\p{L}+\\//u;\nconst other = "runtime-packages/latest?v=2";\nconst own = globSync("../components/x.tsx");\n'
      // A hole of a format string where a name would stand, under the packages folder or climbing, and a climb through `./`.
      + 'const fmt = util.format("packages/%s/src/index.ts", name);\nconst up2 = globSync("../../packages/%s/src");\nconst dot = globSync(".././*/src");\n'
      + 'const pct = globSync("../%s/src");\nconst rate = "packages 50% done";\n'
      // The same through `./`, twice over or on the way to a name, and an extended glob that opens with a bracket.
      + 'const dots = globSync("../././*/src");\nconst paren = fg.sync("../(api|types)/src/**/*.schema.json");\nconst byName = readFileSync(".././api/src/server.ts", "utf8");\n'
      + 'const spelt = readFileSync("../../packages/./api/src/server.ts", "utf8");\nconst under = globSync("../../packages/./*/src");\n'
      // A template hole after a climb that opens its string is found. The dollar of bundled code stands deeper in its string.
      + 'const manifest = readFileSync(`../${pkg}/package.json`, "utf8");\nconst joined = `${base}/../${r}`;\n'
      // The hole may follow the first letters of a name.
      + 'const pre = readFileSync(`../a${rest}/package.json`, "utf8");\n',
    // A climb to the other package that ends in anything but more of a name: a glob, a semicolon, a pipe, a comma, a colon.
    'packages/web/scripts/climbs.mjs': 'const all = globSync("../api*/src/**/*.ts");\nconst listed = execSync("cd ../api; ls src");\nconst count = execSync("ls ../api|wc -l");\n'
      + 'const file = readFileSync("../api.ts", "utf8");\nconst apiary = "../apiary/src";\n',
    'packages/web/config/paths.yml': 'paths: [../api, ../types]\n',
    'packages/web/.env.search': 'SEARCH=../api:../types\nGIT_BIN=git\nDIGIT=digit\n',
    // An import of the web app's own folder beside a read that climbs to the same name: the line is kept.
    'packages/web/src/pages/Mixed.tsx': 'vi.mock("../api/client.js"); const raw = readFileSync(here + "/../api/raw.ts", "utf8");\n'
      + 'vi.mock("../api/client.js"); const dot = readFileSync(here + "/.././api/raw.ts", "utf8");\n',
    // Every kind of text file is searched: a browser case, a shell script, and (for the API) a YAML file.
    'packages/web/e2e/reader.spec.ts': 'const route = readFileSync("../api/src/routes/plans.ts", "utf8");\n',
    'packages/web/scripts/build.sh': '#!/bin/sh\ncat ../api/package.json\n# cat ../api/notes\n',
    'packages/api/config/services.yml': 'assets: ../web/public\n# ../web is the web app\n',
    'packages/api/scripts/stat.mjs': 'const stat = execSync("git diff --stat origin/master -- .");\n',
    'packages/api/scripts/holes.mjs': 'const manifest = readFileSync(`../${name}/package.json`, "utf8");\nconst joined = `${base}/../${r}`;\n',
    // A comment is a comment only where no code follows it, and a star-led line only inside a block comment.
    'packages/web/src/lib/comments.ts': '/* eslint-disable-next-line */ const text = readFileSync("../api/src/a.ts", "utf8");\n/** @type {string} */ const typed = read("../api/src/b.ts");\n'
      + '/* packages/api/src/c.ts is the server\'s side */\n/**\n * See packages/api/src/d.ts.\n */\nconst note = `\n* read ../api/src/e.ts\n`;\n'
      + '/** One line. */\n* packages/api/src/f.ts\n/**\n * Closed here. */ const late = read("../api/src/g.ts");\n',
    'packages/web/index.html': '<!-- packages/api serves this -->\n<!-- built --> <script src="../api/public/boot.js"></script>\n',
    // A hash opens a comment in Python and env files, a private field in TypeScript, and a rule in a stylesheet.
    'packages/web/src/styles/logo.css': '#logo { background: url("../../../api/assets/logo.svg"); }\n',
    'packages/web/.env.example': '# the API is packages/api\nAPI_ROOT=../api/\n',
    'packages/web/src/lib/fields.ts': 'class Reader {\n  #root = "../api/src";\n}\n# packages/api in a heading\n',
    // Markdown is not searched.
    'packages/web/README.md': 'The server is packages/api; see ../api/README.md.\n',
    // The API reading the web app: segments over several lines, a path from the working folder, a docstring.
    'packages/api/src/scripts/assets.ts': 'const folder = resolve(root,\n  "packages",\n  "web",\n  "public");\n',
    'packages/api/src/__tests__/tokens.test.ts': 'const css = readFileSync("../web/src/styles/tokens.css", "utf8");\n',
    'packages/api/scripts/fonts.py': '"""Copies packages/web/src/fonts."""\n# from packages/web\n',
    // Comments, in SQL and in code, and a folder of the API's own.
    'packages/api/drizzle/0001.sql': '-- matches packages/web/src/data/rooms.ts\nSELECT 1;\n',
    'packages/api/src/webhooks.ts': '/**\n * Mirrors packages/web/src/lib/hooks.ts.\n */\nexport const kind = "webhook";\nimport { hook } from "./web/hooks.js";\n',
    // The image's recipe is the API's.
    'Dockerfile': 'COPY packages/web/package.json ./packages/web/\n# packages/web is not copied\nCOPY packages/api ./packages/api\n',
    // Neither side's files: other packages and tools are in full scope whatever they read.
    'tools/lint/reader.mjs': 'const web = "packages/web/src";\nconst api = "packages/api/src";\n',
    'packages/types/src/paths.ts': 'export const WEB = "packages/web";\nexport const API = "packages/api";\n',
  }, 'files that do and do not read across the two packages');
  assert.deepEqual(linesOf(crossReadCandidates(repo.root, 'web')), {
    'packages/web/.env.example': [2],
    'packages/web/.env.search': [1, 2],
    'packages/web/config/hooks.yml': [1, 3, 4],
    'packages/web/config/paths.yml': [1],
    'packages/web/e2e/reader.spec.ts': [1],
    'packages/web/index.html': [2],
    'packages/web/scripts/brackets.mjs': [1, 2, 3, 4, 5],
    'packages/web/scripts/build.sh': [2],
    'packages/web/scripts/climbs.mjs': [1, 2, 3],
    'packages/web/scripts/joined.mjs': [1, 2, 3, 4, 5, 7],
    'packages/web/scripts/partial.mjs': [1, 2, 3, 4, 5, 6, 7, 10, 11, 12, 13, 15, 16, 17, 18, 19, 20, 22],
    'packages/web/scripts/patterns.mjs': [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    'packages/web/scripts/release.sh': [2, 3, 4, 8, 10, 11, 13],
    'packages/web/scripts/segments.mjs': [1],
    'packages/web/scripts/shell.mjs': [1, 2, 3, 4],
    'packages/web/scripts/walk.mjs': [1, 2, 3, 4, 5],
    'packages/web/scripts/words.mjs': [1, 2, 3, 4, 5, 6, 8, 9, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 23, 25],
    'packages/web/scripts/wrapped.mjs': [1, 2, 3, 4, 5],
    'packages/web/src/__tests__/guard.test.ts': [1],
    'packages/web/src/lib/comments.ts': [1, 2, 8, 11, 13],
    'packages/web/src/lib/fields.ts': [2],
    'packages/web/src/lib/names.ts': [1, 2],
    'packages/web/src/pages/Loose.tsx': [1, 2],
    'packages/web/src/pages/Mixed.tsx': [1, 2],
    'packages/web/src/pages/__tests__/far.test.ts': [1],
    'packages/web/src/pages/__tests__/sheet.test.tsx': [1],
    'packages/web/src/styles/logo.css': [1],
  });
  assert.deepEqual(linesOf(crossReadCandidates(repo.root, 'api')), {
    'Dockerfile': [1],
    'packages/api/config/services.yml': [1],
    'packages/api/scripts/fonts.py': [1],
    'packages/api/scripts/holes.mjs': [1],
    'packages/api/scripts/stat.mjs': [1],
    'packages/api/src/__tests__/tokens.test.ts': [1],
    'packages/api/src/scripts/assets.ts': [2, 3],
  });

  // A line is passed by its own words, wherever in its file it now stands. Words that have
  // changed are a new line, and so is any line of a file that is not on the list.
  const found = crossReadCandidates(repo.root, 'api');
  const known = {
    'Dockerfile': { why: 'the image installs from every manifest', reads: ['packages/web/package.json'], lines: ['COPY packages/web/package.json ./packages/web/'] },
    'packages/api/src/scripts/assets.ts': { why: 'one of its two lines looked at', lines: ['"web",'] },
    'packages/api/scripts/fonts.py': { why: 'looked at before it changed', lines: ['"""Copies packages/web/src/styles."""'] },
  };
  assert.deepEqual(unreviewedCandidates(found, known), ['packages/api/config/services.yml:1: assets: ../web/public', 'packages/api/scripts/fonts.py:1: """Copies packages/web/src/fonts."""',
    'packages/api/scripts/holes.mjs:1: const manifest = readFileSync(`../${name}/package.json`, "utf8");',
    'packages/api/scripts/stat.mjs:1: const stat = execSync("git diff --stat origin/master -- .");',
    'packages/api/src/__tests__/tokens.test.ts:1: const css = readFileSync("../web/src/styles/tokens.css", "utf8");', 'packages/api/src/scripts/assets.ts:2: "packages",']);
  assert.deepEqual(goneCandidates(found, known), ['packages/api/scripts/fonts.py: """Copies packages/web/src/styles."""']);

  // A listed line passes only a found line with exactly its words: a longer line that holds them is a new line.
  const TOKENS = 'packages/api/src/__tests__/tokens.test.ts';
  const shorter = { [TOKENS]: { why: 'the same read, listed without its second argument', lines: ['const css = readFileSync("../web/src/styles/tokens.css"'] } };
  assert.deepEqual(unreviewedCandidates(found, shorter).filter((line) => line.startsWith(TOKENS)), [`${TOKENS}:1: const css = readFileSync("../web/src/styles/tokens.css", "utf8");`]);
  assert.deepEqual(goneCandidates(found, shorter), [`${TOKENS}: const css = readFileSync("../web/src/styles/tokens.css"`]);
  // Nor does a listed line pass a found line that is only a part of it.
  const longer = { [TOKENS]: { why: 'the same read, listed with words after it', lines: ['const css = readFileSync("../web/src/styles/tokens.css", "utf8"); // and more'] } };
  assert.deepEqual(unreviewedCandidates(found, longer).filter((line) => line.startsWith(TOKENS)), [`${TOKENS}:1: const css = readFileSync("../web/src/styles/tokens.css", "utf8");`]);

  // A listed line passes one line with its words. A second line with the same words is a new line.
  const twice = repository('package-readers-twice-'); t.after(twice.cleanup);
  twice.commit({ 'packages/api/src/scripts/two.ts': 'const first = join(root,\n  "web",\n  "public");\nconst second = join(other,\n  "web",\n  "src");\n' }, 'the same words twice');
  const both = crossReadCandidates(twice.root, 'api');
  const once = { 'packages/api/src/scripts/two.ts': { why: 'the first was looked at', lines: ['"web",'] } };
  assert.deepEqual(unreviewedCandidates(both, once), ['packages/api/src/scripts/two.ts:5: "web",']);
  const listedTwice = { 'packages/api/src/scripts/two.ts': { why: 'both looked at', lines: ['"web",', '"web",'] } };
  assert.deepEqual(unreviewedCandidates(both, listedTwice), []);
  assert.deepEqual(goneCandidates(both, listedTwice), []);
  assert.equal(goneCandidates(new Map(), listedTwice).length, 2);
});

// Each package's manifest is read by pnpm in every job, whichever package the job is for, so no
// line of either package names that read.
const READ_BY_EVERY_JOB = Object.freeze({ web: 'packages/web/package.json', api: 'packages/api/package.json' });
const sideOfFile = (path) => (path === 'Dockerfile' || path.startsWith('packages/api/') ? 'api' : path.startsWith('packages/web/') ? 'web' : null);

// What says, on the line itself, that a relative path is read from its own file's folder: joined
// to that folder straight before it, or made a URL of that file, and of nothing more, straight
// after it. The line is taken at its word in one thing it cannot show: that `resolve` and `join`
// are node:path's. A folder the file names for itself (`__dirname`, a constant) is not taken so.
const JOINED_TO_ITS_FOLDER = /\b(?:resolve|join)\s*\(\s*import\.meta\.dirname\s*,\s*$/u;
const URL_OF_ITS_FILE = Object.freeze({ before: /\bURL\s*\(\s*$/u, after: /^\s*,\s*import\.meta\.url\s*\)/u });

/**
 * Whether a name written with a glob, a set or a hole could be `name`. What is written is read as
 * the glob it is, and the name is tried against it. A star is any letters and a question mark is
 * one. A class in brackets is one letter it may hold. A list in braces, a group in parentheses
 * and an extended glob (`@(..)`, `+(..)`, `*(..)`, `?(..)`) are each of their alternatives. A
 * format or template hole (`%s`, `${..}`, `$(..)`, `$name`) and `!(..)` are anything. Every other
 * character is a letter of the name as it stands: a plus, an at and a bang where no group
 * follows, a dot, an equals sign. A class that opens with a bang is any one letter, since
 * the libraries that read globs do not agree on it. What cannot be read could be anything: a
 * set, a group or a class that does not close, one that closes without having opened, a bar
 * outside a group, an escape, a class of anything but plain letters, and a plus after what
 * closed or a question mark after a group, which may count it as a pattern does.
 */
function couldBeName(written, name) {
  let at = 0;
  const unread = () => { throw new RangeError('not read'); };
  const closing = (close, from) => { const end = written.indexOf(close, from); return end === -1 ? unread() : end; };
  const letter = (one) => (/[A-Za-z0-9_]/u.test(one) ? one : `\\u{${one.codePointAt(0).toString(16)}}`);
  // The alternatives of a list or a group, from `at` to its `close`.
  const alternatives = (between, close) => {
    const each = [];
    for (;;) {
      each.push(run(between + close));
      if (at >= written.length) unread();
      if (written[at++] === close) return each.join('|');
    }
  };
  // What may not follow what has just closed: a plus, or after a group a question mark.
  const closed = (marks) => { if (marks.includes(written[at] ?? ' ')) unread(); };
  // What stands from `at` up to one of `stops`, as the source of a pattern.
  function run(stops) {
    let source = '';
    while (at < written.length && !stops.includes(written[at])) {
      const here = written[at], group = written[at + 1] === '(';
      if ('@+*?!'.includes(here) && group) {
        at += 2;
        const any = alternatives('|', ')');
        source += here === '!' ? '.*' : `(?:${any})${here === '@' ? '' : here}`; closed('+?');
      } else if (here === '(') {
        at += 1; source += `(?:${alternatives('|', ')')})`; closed('+?');
      } else if (here === '{') {
        at += 1; source += `(?:${alternatives(',', '}')})`; closed('+');
      } else if (here === '[') {
        const end = closing(']', at + 2), not = '!^'.includes(written[at + 1]), inside = written.slice(at + (not ? 2 : 1), end);
        if (!/^[A-Za-z0-9._-]+$/u.test(inside)) unread();
        source += written[at + 1] === '!' ? '.' : `[${not ? '^' : ''}${inside}]`; at = end + 1; closed('+');
      } else if (here === '$') {
        at = written[at + 1] === '{' ? closing('}', at) + 1 : group ? closing(')', at) + 1 : at + 1 + /^[A-Za-z0-9_]*/u.exec(written.slice(at + 1))[0].length;
        source += '.*';
      } else if (here === '%') {
        at += /^%[-+ #0-9.]*[A-Za-z]?/u.exec(written.slice(at))[0].length; source += '.*';
      } else if (here === '*') {
        at += 1; source += '.*';
      } else if (here === '?') {
        at += 1; source += '.';
      } else if (')}]|\\'.includes(here)) {
        unread();
      } else {
        at += 1; source += letter(here);
      }
    }
    return source;
  }
  try { return new RegExp(`^(?:${run('')})$`, 'u').test(name); } catch { return true; }
}

/**
 * The paths of the other package that a line of `path` names outright.
 * - `climbed`: at the end of a quoted relative path that climbs to it. An import, and a path the
 *   line itself joins to its file's folder or makes a URL of its file, is read from that folder
 *   alone. Any other is read from there and from its package's folder (where a package's tests
 *   run): a glob handed to the bundler is among those, since this test does not know where the
 *   bundler reads it from. A climb that lands inside the file's own package, such as the web
 *   app's own `api` folder, names nothing here.
 * - `spelt`: after `packages/<other>`, tidied of `.` and `..`. A name that a glob or a format
 *   hole cuts short names the folder it lies in. In the Dockerfile only what a COPY takes
 *   counts, not where it puts it.
 * - `quoted`: of those, the ones that open a quoted string with no space in it: a path or a glob,
 *   not a sentence.
 * A glob or a hole where a package's name would stand names the whole of the other package
 * wherever what it stands for could be that package's name (`couldBeName`): straight after
 * `packages/` (spelt; quoted where it is, unless the string is written from the root, as the
 * address of a route is), and at the end of a climb that is read in the packages folder or above
 * it (climbed). One that could not be the name names nothing: `../*.json`, `../{src,test}`,
 * `../@types`, the address of a query. A percent sign is read as a format hole, so an encoded
 * address (`../%2e%2e`) fails closed and cannot be listed.
 * Nothing else names a path here: one put together from parts or held deeper in a template; one that
 * stands unquoted or inside a longer string (a command, a path reached through another folder);
 * a climb from a folder held in a variable, or one written after a named folder that is not the
 * other package; a regular expression. Those are the search's stated limit, left to the file's
 * reason.
 */
function namedTargets(path, text) {
  const side = sideOfFile(path), other = OTHER[side], inOther = (landed) => landed === `packages/${other}` || landed.startsWith(`packages/${other}/`);
  const tidy = (landed) => posix.normalize(landed).replace(/\/$/u, '');
  if (path === 'Dockerfile') return { climbed: [], quoted: [], spelt: dockerfileInstructions(text).contextSources.map((source) => tidy(`/${source}`).slice(1)).filter(inOther) };
  const climbed = new Set(), quoted = new Set(), spelt = new Set();
  // A climb, written with either slash, with `./` before, between or after its steps.
  const UP = '(?:\\.{1,2}[\\\\/]+)*\\.\\.[\\\\/]+(?:\\.[\\\\/]+)*';
  // The folders a quoted relative path is read from: its file's alone where the line says so, or
  // that and its package's. `at` is where the opening quote stands.
  const readFrom = (at) => {
    const before = text.slice(0, at), close = text.indexOf(text[at], at + 1), after = close === -1 ? '' : text.slice(close + 1);
    const fromItsFile = IMPORTER.test(before) || JOINED_TO_ITS_FOLDER.test(before) || (URL_OF_ITS_FILE.before.test(before) && URL_OF_ITS_FILE.after.test(after));
    return fromItsFile ? [posix.dirname(path)] : [posix.dirname(path), `packages/${side}`];
  };
  // Whether a tidied path has a glob where a package's name would stand, one that could be the other package.
  const overThePackages = (landed) => {
    const over = new RegExp(`^packages/([A-Za-z0-9._-]*[${GLOB_UNDER_PACKAGES}][^/]*)`, 'u').exec(landed);
    return over !== null && couldBeName(over[1], other);
  };
  // A climb to the other package by its name, ended by its quote, by the end of the line, or by
  // anything that does not continue the name. One that climbs back out to a glob names it too.
  for (const climb of text.matchAll(new RegExp(`([${QUOTES}])(${UP}${other}(?:[\\\\/][^${QUOTES}]*)?)(?=\\1|[^A-Za-z0-9._\\\\/-]|$)`, 'gu'))) {
    for (const from of readFrom(climb.index)) {
      const landed = tidy(posix.join(from, climb[2].replaceAll('\\', '/')));
      if (inOther(landed)) climbed.add(landed);
      else if (overThePackages(landed)) climbed.add(`packages/${other}`);
    }
  }
  // A climb that ends in a glob or a hole: it stands for the names of the folder it is read in.
  // Read in the packages folder it could be the other package; in the repository's own folder,
  // the packages folder; and above that, where no name is known, anything but the address of a
  // query. The climb opens its string, so a dollar counts here as well.
  for (const climb of text.matchAll(new RegExp(`([${QUOTES}])(${UP})([A-Za-z0-9._-]*[${GLOB_AFTER_A_CLIMB}$][^\\\\/${QUOTES}]*)`, 'gu'))) {
    for (const from of readFrom(climb.index)) {
      const folder = tidy(posix.join(from, climb[2].replaceAll('\\', '/')));
      const reaches = folder === 'packages' ? couldBeName(climb[3], other)
        : folder === '.' ? couldBeName(climb[3], 'packages')
          : folder.startsWith('..') && !/^[A-Za-z0-9._-]*\?[A-Za-z0-9._-]+=/u.test(climb[3]);
      if (reaches) climbed.add(`packages/${other}`);
    }
  }
  // Where what stands from `start` to `end` is: whether it opens a quoted string with no space in
  // it, and whether that string is written from the root. The string may reach the packages
  // folder from where it stands: `./`, `../../` or a slash before it.
  const standing = (start, end) => {
    const lead = /(?:\.{0,2}\/)*$/u.exec(text.slice(0, start))[0];
    const open = text[start - lead.length - 1] ?? ' ', close = QUOTES.includes(open) ? text.indexOf(open, end) : -1;
    return { byItself: close !== -1 && !/\s/u.test(text.slice(end, close)), fromTheRoot: lead.startsWith('/') };
  };
  for (const found of text.matchAll(new RegExp(`packages/+(?:\\./+)*${other}(?![A-Za-z0-9_-]|\\.[A-Za-z0-9_-])((?:/+[A-Za-z0-9._-]+)*)`, 'gu'))) {
    const end = found.index + found[0].length;
    // A name cut short by a glob or a format hole could be any name of its folder; the package's own name is kept whole.
    const cutShort = found[1] !== '' && CUTS_A_NAME.includes(text[end] ?? ' ');
    const landed = tidy(cutShort ? posix.dirname(found[0]) : found[0]);
    if (inOther(landed)) { spelt.add(landed); if (standing(found.index, end).byItself) quoted.add(landed); continue; }
    // It climbed back out of the package: to a glob where a package's name would stand, say.
    const whole = /^[^"'`\s]*/u.exec(text.slice(found.index))[0];
    if (!overThePackages(tidy(whole))) continue;
    spelt.add(`packages/${other}`);
    if (standing(found.index, found.index + whole.length).byItself) quoted.add(`packages/${other}`);
  }
  // A glob where the package's name would stand, straight after `packages/`. In a string written
  // from the root it is spelt and not quoted: that is the address of a route far more often than a path.
  for (const found of text.matchAll(new RegExp(`(?<![A-Za-z0-9_-])packages/+(?:\\./+)*([A-Za-z0-9._-]*[${GLOB_UNDER_PACKAGES}][^/${QUOTES}\\s]*)`, 'gu'))) {
    if (!couldBeName(found[1], other)) continue;
    spelt.add(`packages/${other}`);
    const where = standing(found.index, found.index + found[0].length);
    if (where.byItself && !where.fromTheRoot) quoted.add(`packages/${other}`);
  }
  return { climbed: [...climbed], quoted: [...quoted], spelt: [...spelt] };
}

/** Whether `target` is one of `reads`, or lies in a folder that is (a folder is written with a slash at its end). */
const amongReads = (target, reads) => reads.some((read) => (read.endsWith('/') ? `${target}/`.startsWith(read) : target === read));

/**
 * What is wrong between a file's listed lines and its `reads`, as sentences; none when they agree.
 * - A path of the other package that a listed line climbs to, or holds as a quoted string by
 *   itself, must be among the file's reads, whatever the file's reason says: such a line is a read.
 * - In a file that names reads, a path a listed line spells out anywhere under the other package
 *   must be among them too, and every read must be named by one of its lines.
 * So a read written in one of those ways cannot move to another file or folder, or join the list,
 * without its path being named. A file listed as reading nothing may still hold a path of the
 * other package in any other way (in a sentence, unquoted, inside a longer string, put together
 * from parts): there its reason is what a person reads.
 */
function readsAtOdds(path, entry) {
  const reads = entry.reads ?? [], odds = [];
  const named = entry.lines.map((line) => namedTargets(path, line));
  const all = named.flatMap(({ climbed, quoted, spelt }) => [...climbed, ...quoted, ...(entry.reads === undefined ? [] : spelt)]);
  for (const target of new Set(all)) if (!amongReads(target, reads)) odds.push(`a listed line names ${target}, which is not among the file's reads`);
  for (const read of reads) if (!all.some((target) => amongReads(target, [read]))) odds.push(`no listed line names ${read}, which is among the file's reads`);
  return odds;
}

/**
 * What is wrong with a list of lines that have been looked at, held against the paths the rule
 * keeps out of both paths (`left`), as sentences; none for a list that holds.
 */
function listAtOdds(known, left = LEFT_IN_FULL_SCOPE) {
  const odds = [], named = { web: new Set(), api: new Set() };
  for (const [path, entry] of Object.entries(known)) {
    const side = sideOfFile(path);
    if (side === null) { odds.push(`${path}: not a file of the web app, of the API, or the Dockerfile`); continue; }
    if (typeof entry.why !== 'string' || entry.why.length < 20) odds.push(`${path}: no reason of twenty letters or more`);
    const unknown = Object.keys(entry).filter((key) => !['why', 'reads', 'lines'].includes(key));
    if (unknown.length > 0) odds.push(`${path}: a key the list does not know (${unknown.join(', ')})`);
    if (!Array.isArray(entry.lines) || entry.lines.length === 0 || !entry.lines.every((line) => typeof line === 'string' && line === line.trim() && line !== '')) {
      odds.push(`${path}: its lines are not a list of whole lines, each without the space around it`);
      continue;
    }
    if (entry.reads !== undefined) {
      if (!Array.isArray(entry.reads) || entry.reads.length === 0) { odds.push(`${path}: what it reads is not a list of paths`); continue; }
      // A file of one side reads the other side's package, and the rule must name exactly that path and keep it out.
      for (const read of entry.reads) {
        const onASide = packageSideOf(read.endsWith('/') ? `${read}any-file.ts` : read);
        if (!left[OTHER[side]].includes(read)) odds.push(`${path} reads ${read}, which LEFT_IN_FULL_SCOPE.${OTHER[side]} in package-scope.mjs does not name`);
        else if (onASide !== null) odds.push(`${path} reads ${read}, which the rule puts on the ${onASide} side all the same`);
        named[OTHER[side]].add(read);
      }
    }
    // What a file's listed lines name outright agrees with what the file is said to read.
    odds.push(...readsAtOdds(path, entry).map((odd) => `${path}: ${odd}`));
  }
  // And nothing is kept out without a reader that the list names: when the last reader of a path goes, so does the path.
  for (const [side, lefts] of Object.entries(left)) {
    for (const kept of lefts) if (kept !== READ_BY_EVERY_JOB[side] && !named[side].has(kept)) odds.push(`LEFT_IN_FULL_SCOPE.${side} names ${kept}, which no listed line reads`);
    if (!lefts.includes(READ_BY_EVERY_JOB[side])) odds.push(`LEFT_IN_FULL_SCOPE.${side} does not name ${READ_BY_EVERY_JOB[side]}, which every job reads`);
  }
  return odds;
}

test('a name written with a glob, a set or a hole is tried against what it stands for', () => {
  // What could be the name: a star is any letters and a question mark one; a class is one letter it may hold; a
  // list in braces, a group and an extended glob are each of their alternatives; a hole is anything.
  for (const written of ['*', 'a*', '*i', 'a*i', 'api*', 'a?i', '???', '{api,types}', '{types,api}', 'ap{i,p}', '{a{p,q}i,x}', '{,x}api', '[a-c]pi', 'a[op]i', '[!x]pi', '[^x]pi',
    '(api|types)', '@(api|types)', '+(a|p|i)', '*(api|types)', '*(x)api', '*(a|p|i)', '?(x)api', '!(types)', '!(api)', '%s', 'a%si', 'a%5.2fi', '${name}', 'a${x}i', '$name', 'a$b',
    '$(basename "$PWD")'])
    assert.equal(couldBeName(written, 'api'), true, written);
  // A class that opens with a bang is any one letter: the libraries that read globs do not agree on it.
  for (const written of ['[!a]pi', '[!x]pi', 'a[!p]i']) assert.equal(couldBeName(written, 'api'), true, written);
  assert.equal(couldBeName('[!a]pix', 'api'), false);
  // What could not: letters, an ending, a count of letters, a set or a class that are another name's; a plus, an
  // at or a bang with no group after it, which is a letter; and the address of a query, by its equals sign.
  for (const written of ['t*', '*.json', '*.config.{ts,js}', '*.{ts,tsx}', '{src,test}', '{types,ui}', '[st]*', '[^a]pi', '@types', '(marketing)', '@(web|types)', '+(w|e|b)', '?(x)web',
    'a+i', 'a@i', 'a!i', 'a?', '????', 'a,i', 'a i', 'a=i', '?tab=tables', '%sx',
    // an at before a group is one of its alternatives and no more; a dot is a dot
    '@(a|p|i)', 'a.i', 'ap.'])
    assert.equal(couldBeName(written, 'api'), false, written);
  // What cannot be read could be anything: a set, a group or a class that does not close, one that closes
  // without having opened, a bar outside a group, an escape, a class of anything but plain letters; and a plus
  // after what closed, or a question mark after a group, which may count it as a pattern does.
  for (const written of ['a{pi', 'a(pi', 'a[pi', '@(api', '${name', '$(name', 'x}', 'x)', 'x]', 'x|y', 'x\\wy', '[[:alpha:]]x', '[z-a]x', '[]x',
    '(x)+', '@(x)+', '{x,y}+', '[xy]+', '(x)?', '?(x)?y', '[x|y]pi', '[x\\d]pi'])
    assert.equal(couldBeName(written, 'api'), true, written);
  // It is the name that is tried: the same words against another one.
  assert.equal(couldBeName('{api,types}', 'web'), false);
  assert.equal(couldBeName('p*', 'packages'), true);
  assert.equal(couldBeName('*.txt', 'packages'), false);
});

test('a listed line that names a path of the other package outright is held to its file\'s reads', () => {
  const GUARD = 'packages/web/src/__tests__/guard.test.ts';
  const NOTHING = { climbed: [], quoted: [], spelt: [] };
  // A climb is read from the package's folder and from the file's own: one of the two lands in the API here.
  assert.deepEqual(namedTargets(GUARD, '"../api/emails",'), { ...NOTHING, climbed: ['packages/api/emails'] });
  assert.deepEqual(namedTargets('packages/web/src/lib/__tests__/ortho.test.ts', 'const route = readFileSync(resolve(import.meta.dirname, "../../../../api/src/routes/plans.ts"), "utf8");'),
    { ...NOTHING, climbed: ['packages/api/src/routes/plans.ts'] });
  // The web app's own api folder, and a word that is only a word, name nothing in the API.
  assert.deepEqual(namedTargets('packages/web/src/pages/Desk.tsx', 'import { get } from "../api/client.js";'), NOTHING);
  assert.deepEqual(namedTargets('packages/web/src/lib/names.ts', 'export const source = "api";'), NOTHING);
  // A path the line itself reads from its own file is read from there alone: the web app's own api folder again.
  const OWN = 'packages/web/src/__tests__/own.test.ts';
  assert.deepEqual(namedTargets(OWN, 'const src = readFileSync(resolve(import.meta.dirname, "../api/client.ts"), "utf8");'), NOTHING);
  assert.deepEqual(namedTargets(OWN, 'const src = readFileSync(path.join(import.meta.dirname, "../api/client.ts"), "utf8");'), NOTHING);
  assert.deepEqual(namedTargets(OWN, 'const worker = new Worker(new URL("../api/x.worker.ts", import.meta.url));'), NOTHING);
  // Nothing else says so: a path with no base; the file's folder handed to anything but a join; another
  // argument between the two; a folder the file names for itself; a URL from another base, or from one that
  // only begins with the file's; anything else made with the file's URL; and a glob handed to the bundler.
  for (const line of ['const src = readFileSync("../api/client.ts", "utf8");', 'const rel = relative(import.meta.dirname, "../api/client.ts");',
    'const src = resolve(import.meta.dirname, "..", "../api/client.ts");', 'const src = readFileSync(join(__dirname, "../api/client.ts"), "utf8");',
    'const url = new URL("../api/client.ts", base);', 'const url = new URL("../api/client.ts", import.meta.url + "/../../..");',
    'const url = new URL("../api/client.ts", import.meta.url.replace(/src\\/.*$/u, ""));', 'const url = fetch("../api/client.ts", import.meta.url);'])
    assert.deepEqual(namedTargets(OWN, line), { ...NOTHING, climbed: ['packages/api/client.ts'] }, line);
  // A climb that nothing ties to its file is read from the file's folder too, not from the package's alone.
  assert.deepEqual(namedTargets('packages/web/src/styles/logo.css', '#logo { background: url("../../../api/assets/logo.svg"); }'), { ...NOTHING, climbed: ['packages/api/assets/logo.svg'] });
  assert.deepEqual(namedTargets(OWN, 'const found = import.meta.glob("../api/*.ts");'), { ...NOTHING, climbed: ['packages/api/*.ts'] });
  // A path spelt out, by the API of the web app: a quoted string that is nothing but the path, or a glob
  // under it, is named outright; a path in segments names nothing; a neighbour's name is not the package's.
  const ASSETS = 'packages/api/src/scripts/assets.ts';
  assert.deepEqual(namedTargets(ASSETS, '"packages/web/public/splats/reception",'), { climbed: [], quoted: ['packages/web/public/splats/reception'], spelt: ['packages/web/public/splats/reception'] });
  assert.deepEqual(namedTargets(ASSETS, 'const text = readFileSync(resolve(root, "./packages/web/src/data/rooms.ts"), "utf8");'),
    { climbed: [], quoted: ['packages/web/src/data/rooms.ts'], spelt: ['packages/web/src/data/rooms.ts'] });
  assert.deepEqual(namedTargets(ASSETS, 'const text = readFileSync(resolve(here, "../../packages/web/src/data/rooms.ts"), "utf8");').quoted, ['packages/web/src/data/rooms.ts']);
  assert.deepEqual(namedTargets(ASSETS, '"web",'), NOTHING);
  assert.deepEqual(namedTargets(ASSETS, '"packages/webhooks/src",'), NOTHING);
  // A file beside the packages whose name only begins with the package's is not the package; a sentence that ends at the package's name is.
  assert.deepEqual(namedTargets(ASSETS, '"packages/web.config.json",'), NOTHING);
  assert.deepEqual(namedTargets(ASSETS, '// the web app lives in packages/web.'), { ...NOTHING, spelt: ['packages/web'] });
  // A sentence that holds such a path is not the path: there the file's reason is what a person reads.
  assert.deepEqual(namedTargets(ASSETS, 'throw new Error("packages/web/src/data/rooms.ts was not found");'), { ...NOTHING, spelt: ['packages/web/src/data/rooms.ts'] });
  // A path is tidied of its climbs, and a name that a glob cuts short names the folder it lies in.
  assert.deepEqual(namedTargets(ASSETS, '"packages/web/public/splats/reception/../grand-hall",').quoted, ['packages/web/public/splats/grand-hall']);
  assert.deepEqual(namedTargets(ASSETS, '"packages/web/public/splats/reception*/0_0.sog",').quoted, ['packages/web/public/splats']);
  assert.deepEqual(namedTargets(ASSETS, 'const all = globSync("packages/web*/src");').quoted, ['packages/web']);
  // The package's own name is kept whole before what would only cut a longer name short: a bar, or the question mark of a query.
  assert.deepEqual(namedTargets(ASSETS, 'run("grep", ["-E", "packages/web|tools", "changed.txt"]);').spelt, ['packages/web']);
  assert.deepEqual(namedTargets(ASSETS, 'return fetch("/packages/web?limit=10");').spelt, ['packages/web']);
  assert.deepEqual(namedTargets(GUARD, 'const both = "packages/api|packages/types";').spelt, ['packages/api']);
  // A glob or a pattern where a package's name would stand could be any package, so it names the whole of the
  // other one. Straight after `packages/`, in a quoted string by itself or reached by a climb:
  for (const line of ['const all = globSync("packages/*/src/index.ts");', 'const w = globSync("packages/w*/src");', 'const q = globSync("packages/we?/src");',
    'const set = globSync("packages/{web,types}/src");', 'const fmt = util.format("packages/%s/src/index.ts", name);'])
    assert.deepEqual(namedTargets(ASSETS, line), { climbed: [], quoted: ['packages/web'], spelt: ['packages/web'] }, line);
  // The same in a file of the web app, in each kind of quote, with a doubled slash or `./` on the way, and reached by a climb.
  for (const line of ['const all = globSync("packages/*/src/index.ts");', 'const a = globSync("packages/a*/src/**/*.ts");', 'const q = globSync("packages/ap?/src");',
    'const set = globSync("packages/{api,types}/src");', "const one = globSync('packages/*/src');", 'const tick = globSync(`packages/*/src`);', 'const twice = globSync("packages//*/src");',
    'const dot = globSync("packages/./*/src");', 'const far = globSync("../../packages/*/src");'])
    assert.deepEqual(namedTargets(GUARD, line).quoted, ['packages/api'], line);
  assert.deepEqual(namedTargets(ASSETS, 'const far = globSync("../../packages/*/src");').quoted, ['packages/web']);
  // A path that names the other package and climbs back out of it to a glob is such a glob too.
  assert.deepEqual(namedTargets(ASSETS, 'const back = globSync("packages/web/../*/src");').quoted, ['packages/web']);
  assert.deepEqual(namedTargets(ASSETS, 'const side = globSync("packages/web/../t*/src");'), NOTHING);
  // Each character that stands for letters of a name under the packages folder does: a star, a question mark and
  // a hole, and a set, a group or a class that does not close and so cannot be read. They are written out here,
  // and below, so that a list which loses one fails. A plus, an at or a bang is a letter of a name unless a
  // group follows it.
  for (const cut of '*{$([?%') assert.deepEqual(namedTargets(ASSETS, `const all = globSync("packages/w${cut}b/src");`).spelt, ['packages/web'], cut);
  for (const mark of '+@!') {
    assert.deepEqual(namedTargets(ASSETS, `const all = globSync("packages/w${mark}b/src");`), NOTHING, mark);
    assert.deepEqual(namedTargets(ASSETS, `const all = globSync("packages/w${mark}(e)b/src");`).spelt, ['packages/web'], mark);
  }
  // An address written from the root is, far more often than a path, the address of a route: a glob or a hole in it
  // is spelt, and not quoted, so a file that names no reads may list it with its reason. A query string is no glob.
  assert.deepEqual(namedTargets(ASSETS, 'return api.get(`/packages/${id}`);'), { ...NOTHING, spelt: ['packages/web'] });
  assert.deepEqual(namedTargets(ASSETS, 'return fetch("/packages/?limit=10");'), NOTHING);
  assert.deepEqual(namedTargets(ASSETS, 'const text = readFileSync(join(root, "/packages/web/src/data/rooms.ts"), "utf8");').quoted, ['packages/web/src/data/rooms.ts']);
  // in a sentence it is spelt and not quoted; and first letters that are not the other package's name nothing.
  assert.deepEqual(namedTargets(ASSETS, 'throw new Error("no file matches packages/*/src here");'), { ...NOTHING, spelt: ['packages/web'] });
  for (const line of ['const t = globSync("packages/t*/src");', 'const hooks = globSync("packages/webhooks*/src");', 'const own = globSync("packages/api/src/*.ts");', 'const rate = "packages 50% done";',
    'const eb = globSync("packages/eb*/src");', 'const other = globSync("runtime-packages/*/latest");',
    // a question mark is one letter, and what follows it must be the name's own ending
    'const wx = globSync("packages/w?x/src");'])
    assert.deepEqual(namedTargets(ASSETS, line), NOTHING, line);
  // And at the end of a climb to the packages folder, read as any other climb is: from the file's folder and
  // from its package's folder, where its tests run.
  const WHOLE = { ...NOTHING, climbed: ['packages/api'] };
  for (const line of ['const all = globSync("../api*/src/**/*.ts");', 'const one = readFileSync("../api?/src/server.ts", "utf8");', 'const set = globSync("../{api,types}/src/**/*.json");',
    'const any = globSync("../*/src/**/*.schema.json");', 'const a = globSync("../a*/src");', 'const dot = globSync(".././*/src");', 'const pct = globSync("../%s/src");',
    'const found = import.meta.glob("../*/index.ts");', 'const list = "../api:../types";', 'const cmd = "../api;../types";',
    // in the other quotes, with backslashes, doubled slashes and `./` on the way, and after a climb back out of the other package
    "const one = globSync('../*/src');", 'const tick = globSync(`../*/src`);', 'const back = globSync("..\\\\*\\\\src");', 'const twice = globSync("..//*//src");', 'const lead = globSync("./../*/src");',
    'const dots = globSync("../././*/src");', 'const paren = fg.sync("../(api|types)/src/**/*.schema.json");', 'const out = globSync("../api/../*/src/*.json");'])
    assert.deepEqual(namedTargets(GUARD, line), WHOLE, line);
  // Each character that stands for a name after a climb does, and each thing that can end a climb by name ends it.
  for (const glob of '*{([?%') assert.deepEqual(namedTargets(GUARD, `const all = globSync("../a${glob}i/src");`), WHOLE, glob);
  for (const mark of '+@!') {
    assert.deepEqual(namedTargets(GUARD, `const all = globSync("../a${mark}i/src");`), NOTHING, mark);
    assert.deepEqual(namedTargets(GUARD, `const all = globSync("../a${mark}(p)i/src");`), WHOLE, mark);
  }
  for (const ender of [',', '|', ')', '#', '=', '>', ' ', '*', '?']) assert.deepEqual(namedTargets(GUARD, `const list = "../api${ender}x";`), WHOLE, ender);
  assert.deepEqual(namedTargets(GUARD, 'const cut = "../api'), WHOLE);
  for (const line of ['const t = "../api-types/src";', 'const v = "../api_v2/src";', 'const d = "../api.d.ts";']) assert.deepEqual(namedTargets(GUARD, line), NOTHING, line);
  // A climb to it by its name through `./`, as any other climb by name.
  assert.deepEqual(namedTargets(GUARD, 'const byName = readFileSync(".././api/src/server.ts", "utf8");'), { ...NOTHING, climbed: ['packages/api/src/server.ts'] });
  // The same from a file of the API, where the web app is the other package.
  for (const line of ['const pub = globSync("../web*/public/**");', 'const w = globSync("../w*/src");', "const any = globSync('../*/src');", 'const set = globSync("../{web,types}/src");'])
    assert.deepEqual(namedTargets(ASSETS, line), { ...NOTHING, climbed: ['packages/web'] }, line);
  for (const line of ['const a = globSync("../a*/src");', 'const wx = globSync("../w?x/src");']) assert.deepEqual(namedTargets(ASSETS, line), NOTHING, line);
  // A glob nothing ties to its file is read from the file's folder too, not from its package's alone.
  assert.deepEqual(namedTargets('packages/web/src/x.ts', 'const found = import.meta.glob("../../a*/src/*.ts");'), WHOLE);
  // From the repository's own folder a glob could be the packages folder itself; above it, anything.
  assert.deepEqual(namedTargets(GUARD, 'const all = globSync("../../*/api/src");'), WHOLE);
  assert.deepEqual(namedTargets(GUARD, 'const p = globSync("../../p*/api/src");'), WHOLE);
  assert.deepEqual(namedTargets(GUARD, 'const whole = globSync("../../packages*/api/src");'), WHOLE);
  assert.deepEqual(namedTargets(GUARD, 'const d = globSync("../../d*/state");'), NOTHING);
  assert.deepEqual(namedTargets(GUARD, 'const out = globSync("../../../*/x");'), WHOLE);
  assert.deepEqual(namedTargets(GUARD, 'const up = globSync(resolve(import.meta.dirname, "../../../../../*/x"));'), WHOLE);
  assert.deepEqual(namedTargets(GUARD, 'const upper = globSync(resolve(import.meta.dirname, "../../../../../../*/x"));'), WHOLE);
  // What cannot be the other package names nothing: a glob the line reads from its own file, which stays inside
  // its package; one whose first letters, or whose ending, are not the other package's; the address of a query;
  // and a file or a folder beside the packages that is only named after one.
  for (const line of ['<Link to="../?tab=tables">Tables</Link>', 'const pages = import.meta.glob("../*.tsx");', 'const json = globSync("../*.json");', 'const txt = globSync("../../*.txt");',
    'const four = globSync("../?pi-v2/src");', 'const two = globSync("../?i/src");', 'const px = globSync("../?px/src");', 'const under = globSync("packages/?px/src");'])
    assert.deepEqual(namedTargets(GUARD, line), NOTHING, line);
  assert.deepEqual(namedTargets(GUARD, 'const one = globSync("../?pi/src");'), WHOLE);
  // A set, a class or a group is read as what it stands for, and a plus, an at or a bang with no group after it
  // is a letter. None of these can be the other package, from a file of either one.
  for (const line of ['const cfg = globSync("../*.config.{ts,js}");', 'const own = globSync("../{src,test}/**/*.ts");', 'const pages = import.meta.glob("../*.{ts,tsx}");',
    'const some = globSync("../[st]*/**/*.ts");', 'const types = readFileSync("../@types/global.d.ts", "utf8");', 'const route = "../(marketing)/about";',
    'const under = globSync("packages/{types,ui}/src");', 'const cls = globSync("packages/[tu]*/src");', 'const scoped = "packages/@types/x";', 'const ends = globSync("packages/*.{json,yml}");'])
    for (const file of [GUARD, ASSETS]) assert.deepEqual(namedTargets(file, line), NOTHING, `${file}: ${line}`);
  // These can: the other package is among what the set, the class or the group holds, or the group may hold anything.
  for (const line of ['const ext = globSync("../*(api|types)/src/**/*.ts");', 'const set = globSync("../{api,types}/src");', 'const cls = globSync("../[a-c]pi/src");',
    'const one = globSync("../@(api|web)/src");', 'const end = globSync("../ap{i,p}/src");', 'const nest = globSync("../{a{p,q}i,types}/src");', 'const opt = globSync("../?(x)api/src");',
    'const not = globSync("../!(types)/src");', 'const emp = globSync("../{,x}api/src");'])
    assert.deepEqual(namedTargets(GUARD, line), WHOLE, line);
  assert.deepEqual(namedTargets(GUARD, 'const under = globSync("packages/*(api|types)/src/**/*.ts");').quoted, ['packages/api']);
  for (const line of ['const opt = globSync("../?(web|types)/src");', 'const set = globSync("../{web,types}/src");', 'const cls = globSync("../[vw]eb/src");'])
    assert.deepEqual(namedTargets(ASSETS, line), { ...NOTHING, climbed: ['packages/web'] }, line);
  // The address of a query is no glob above the repository either; any other glob there could be anything.
  const DEEP = 'packages/web/src/pages/a/b/Deep.tsx';
  assert.deepEqual(namedTargets(DEEP, '<Link to="../../../?tab=tables">Tables</Link>'), NOTHING);
  assert.deepEqual(namedTargets(DEEP, 'const up = globSync("../../../?ab/x");'), WHOLE);
  // A percent sign is read as a format hole, so an encoded address fails closed: that is a stated limit.
  assert.deepEqual(namedTargets('packages/api/src/__tests__/inject.test.ts', 'await app.inject({ url: "../%2e%2e/etc/passwd" });'), { ...NOTHING, climbed: ['packages/web'] });
  // A template hole straight after a climb that opens its string could be any name, as a format hole is, unless
  // what follows it could not. A hole deeper in its string is put together from parts, and names nothing.
  assert.deepEqual(namedTargets(GUARD, 'const manifest = readFileSync(`../${pkg}/package.json`, "utf8");'), WHOLE);
  assert.deepEqual(namedTargets(GUARD, 'const pre = readFileSync(`../a${rest}/package.json`, "utf8");'), WHOLE);
  assert.deepEqual(namedTargets(GUARD, 'const pre = readFileSync(`../w${rest}/package.json`, "utf8");'), NOTHING);
  assert.deepEqual(namedTargets(GUARD, 'const sh = execSync("cat ../$PKG/package.json");'), NOTHING);
  assert.deepEqual(namedTargets(GUARD, 'const sh = "../$PKG/package.json";'), WHOLE);
  assert.deepEqual(namedTargets(ASSETS, 'const src = readdirSync(`../${pkg}/src`);'), { ...NOTHING, climbed: ['packages/web'] });
  for (const line of ['const own = readFileSync(`../${name}.json`, "utf8");', 'const joined = `${base}/../${r}`;'])
    for (const file of [GUARD, ASSETS]) assert.deepEqual(namedTargets(file, line), NOTHING, `${file}: ${line}`);
  // The package's name is reached through `./` and through a doubled slash, from a file of either package.
  for (const way of ['packages/./', 'packages//', 'packages/.//']) {
    assert.deepEqual(namedTargets(ASSETS, `const text = readFileSync(join(root, "${way}web/src/data/rooms.ts"), "utf8");`).quoted, ['packages/web/src/data/rooms.ts'], way);
    assert.deepEqual(namedTargets(GUARD, `const text = readFileSync(join(root, "${way}api/src/server.ts"), "utf8");`).quoted, ['packages/api/src/server.ts'], way);
  }
  for (const line of ['const near = globSync(resolve(import.meta.dirname, "../*/index.ts"));', 'const t = globSync("../t*/src");', 'const types = globSync("../types*/src");',
    'const file = readFileSync("../api.ts", "utf8");', 'const apiary = "../apiary/src";', 'const pi = globSync("../pi*/src");'])
    assert.deepEqual(namedTargets(GUARD, line), NOTHING, line);
  // Every character a glob or a pattern cuts a name short with.
  for (const cut of '*{$([?+@!%\\|') assert.deepEqual(namedTargets(ASSETS, `"packages/web/public/splats/reception${cut}x/0.sog",`).quoted, ['packages/web/public/splats'], cut);
  assert.deepEqual(namedTargets(ASSETS, '"packages/web/../api/src",'), NOTHING);
  // The Dockerfile: what a COPY takes, not where it puts it.
  assert.deepEqual(namedTargets('Dockerfile', 'COPY packages/web/package.json ./packages/web/'), { ...NOTHING, spelt: ['packages/web/package.json'] });

  const reads = ['packages/api/emails/', 'packages/api/src/services/email-templates.tsx'];
  const lines = ['"../api/emails",', '"../api/src/services/email-templates.tsx",'];
  assert.deepEqual(readsAtOdds(GUARD, { why: 'the claim guard scans these', reads, lines }), []);
  // A new read listed beside the others without its path.
  assert.deepEqual(readsAtOdds(GUARD, { why: 'the claim guard scans these', reads, lines: [...lines, '"../api/src/server.ts",'] }),
    ['a listed line names packages/api/src/server.ts, which is not among the file\'s reads']);
  // A read that has moved to another folder, its line listed again and its path left as it was.
  assert.deepEqual(readsAtOdds(GUARD, { why: 'the claim guard scans these', reads, lines: ['"../api/emails-v2",', lines[1]] }),
    ['a listed line names packages/api/emails-v2, which is not among the file\'s reads', 'no listed line names packages/api/emails/, which is among the file\'s reads']);
  // A read listed under a reason, with no reads at all.
  assert.deepEqual(readsAtOdds(GUARD, { why: 'said to be only a message', lines: ['"../api/src/server.ts",'] }),
    ['a listed line names packages/api/src/server.ts, which is not among the file\'s reads']);
  // A glob over the packages cannot be listed with a reason: it names the whole of the other package.
  assert.deepEqual(readsAtOdds(GUARD, { why: 'said to check the web app\'s own schemas', lines: ['for (const f of globSync("../*/src/**/*.schema.json")) check(f);'] }),
    ['a listed line names packages/api, which is not among the file\'s reads']);
  assert.deepEqual(readsAtOdds(ASSETS, { why: 'said to be a script no job runs', lines: ['const all = globSync("packages/*/src/index.ts");'] }),
    ['a listed line names packages/web, which is not among the file\'s reads']);
  // The address of a route, in a file that reads nothing: listed with its reason.
  assert.deepEqual(readsAtOdds('packages/web/src/api/offers.ts', { why: 'the address of a route of the API, not a path', lines: ['return api.get(`/packages/${id}`);'] }), []);
  // A message that spells a path out, in a file that reads nothing: its reason stands.
  assert.deepEqual(readsAtOdds('packages/api/scripts/fonts.py', { why: 'a script no job runs', lines: ['"""Copies packages/web/src/fonts."""'] }), []);
  // A read spelt out whole, in a file listed as reading nothing: the path is named whatever the reason says.
  assert.deepEqual(readsAtOdds('packages/api/src/__tests__/rooms.test.ts', { why: 'said to be only a message', lines: ['const text = readFileSync(resolve(root, "packages/web/src/data/rooms.ts"), "utf8");'] }),
    ['a listed line names packages/web/src/data/rooms.ts, which is not among the file\'s reads']);
  // A listed line whose path climbs away from the folder that is read, or globs beside it.
  const RECEPTION = { why: 'the reception room\'s files', reads: ['packages/web/public/splats/reception/'] };
  assert.deepEqual(readsAtOdds(ASSETS, { ...RECEPTION, lines: ['"packages/web/public/splats/reception",'] }), []);
  assert.deepEqual(readsAtOdds(ASSETS, { ...RECEPTION, lines: ['"packages/web/public/splats/reception/../grand-hall",'] }),
    ['a listed line names packages/web/public/splats/grand-hall, which is not among the file\'s reads', 'no listed line names packages/web/public/splats/reception/, which is among the file\'s reads']);
  assert.deepEqual(readsAtOdds(ASSETS, { ...RECEPTION, lines: ['"packages/web/public/splats/reception*/0_0.sog",'] }),
    ['a listed line names packages/web/public/splats, which is not among the file\'s reads', 'no listed line names packages/web/public/splats/reception/, which is among the file\'s reads']);
  // In a file that names reads, a path spelt out anywhere is held to them: a second copy, a path inside a sentence.
  assert.deepEqual(readsAtOdds('Dockerfile', { why: 'the image installs from every manifest', reads: ['packages/web/package.json'],
    lines: ['COPY packages/web/package.json ./packages/web/', 'COPY packages/web/vercel.json ./packages/web/'] }), ['a listed line names packages/web/vercel.json, which is not among the file\'s reads']);
  assert.deepEqual(readsAtOdds(ASSETS, { ...RECEPTION, lines: ['"packages/web/public/splats/reception",', 'throw new Error("packages/web/src/data/rooms.ts was not found");'] }),
    ['a listed line names packages/web/src/data/rooms.ts, which is not among the file\'s reads']);
  // The web app's own api folder, read from the file that names it: a line that can be listed with its reason.
  assert.deepEqual(readsAtOdds(OWN, { why: 'reads the web app\'s own API client', lines: ['const src = readFileSync(resolve(import.meta.dirname, "../api/client.ts"), "utf8");'] }), []);
  // A folder among the reads covers a file in it, and a file does not cover its neighbour.
  assert.equal(amongReads('packages/api/emails/welcome.tsx', reads), true);
  assert.equal(amongReads('packages/api/emails-v2', reads), false);
  assert.equal(amongReads('packages/api/src/services/email-templates.tsx.bak', reads), false);
});

test('the list of lines that have been looked at says why for every file, and every read it names is kept out of both paths', () => {
  assert.deepEqual(listAtOdds(KNOWN_READS), [], 'In .github/scripts/package-scope.known-reads.json. Where a listed line is said to name a path of the other package that it does not read:\n'
    + '- a path read from the file\'s own folder says so on its line: `resolve(import.meta.dirname, ...)` or `join(import.meta.dirname, ...)` of node:path, or `new URL(..., import.meta.url)`;\n'
    + '- a glob handed to the bundler is written with the bundler\'s alias or from its root, not as a climb;\n'
    + '- a glob or a format hole where a package\'s name would stand (`../*/src`, `packages/a*/src`) names the whole of the other package and cannot be listed: write the folders it reads by their names, or, where the string is no path at all, put it together from its parts;\n'
    + '- a quoted path that is only data (a name in a message, a pattern to leave out) cannot be listed with a reason: say it in a sentence or put it together from its parts, which review then holds.');

  // The check itself, on a small list of its own that is wrong in each way it knows.
  const GUARD = 'packages/web/src/__tests__/guard.test.ts', WORD = 'packages/web/src/lib/names.ts';
  const guard = { why: 'the claim guard scans these templates', reads: ['packages/api/emails/'], lines: ['"../api/emails",'] };
  const word = { why: 'a word that is not a path into the API', lines: ['export const source = "api";'] };
  const left = { web: ['packages/web/package.json'], api: ['packages/api/package.json', 'packages/api/emails/'] };
  const wrong = (changed, kept = left) => listAtOdds({ [GUARD]: guard, [WORD]: word, ...changed }, kept);
  assert.deepEqual(wrong({}), []);
  assert.deepEqual(wrong({ 'tools/lint/reader.mjs': word }), ['tools/lint/reader.mjs: not a file of the web app, of the API, or the Dockerfile']);
  for (const why of ['too short', undefined, Array(20).fill('x')])
    assert.deepEqual(wrong({ [WORD]: { ...word, why } }), [`${WORD}: no reason of twenty letters or more`], String(why));
  assert.deepEqual(wrong({ [WORD]: { ...word, note: 'kept for later' } }), [`${WORD}: a key the list does not know (note)`]);
  for (const lines of [[], 'export const source = "api";', [' export const source = "api";'], [''], [7]])
    assert.deepEqual(wrong({ [WORD]: { ...word, lines } }), [`${WORD}: its lines are not a list of whole lines, each without the space around it`], JSON.stringify(lines));
  for (const reads of [[], 'packages/api/emails/'])
    assert.deepEqual(wrong({ [WORD]: { ...word, reads } }), [`${WORD}: what it reads is not a list of paths`], JSON.stringify(reads));
  // A read the rule does not name, and one it names in the list of paths but would still put on a side.
  const more = { ...guard, reads: [...guard.reads, 'packages/api/src/server.ts'], lines: [...guard.lines, '"../api/src/server.ts",'] };
  assert.deepEqual(wrong({ [GUARD]: more }), [`${GUARD} reads packages/api/src/server.ts, which LEFT_IN_FULL_SCOPE.api in package-scope.mjs does not name`]);
  assert.deepEqual(wrong({ [GUARD]: more }, { ...left, api: [...left.api, 'packages/api/src/server.ts'] }), [`${GUARD} reads packages/api/src/server.ts, which the rule puts on the api side all the same`]);
  // The same for a folder: the rule is asked about a file in it.
  const folder = { ...guard, reads: [...guard.reads, 'packages/api/src/routes/'], lines: [...guard.lines, '"../api/src/routes",'] };
  assert.deepEqual(wrong({ [GUARD]: folder }, { ...left, api: [...left.api, 'packages/api/src/routes/'] }), [`${GUARD} reads packages/api/src/routes/, which the rule puts on the api side all the same`]);
  // What a file's listed lines name outright agrees with what the file is said to read.
  assert.deepEqual(wrong({ [GUARD]: { ...guard, lines: [...guard.lines, '"../api/src/server.ts",'] } }), [`${GUARD}: a listed line names packages/api/src/server.ts, which is not among the file's reads`]);
  // Nothing is kept out without a reader that the list names: when the last reader of a path goes, so does the path.
  assert.deepEqual(listAtOdds({ [WORD]: word }, left), ['LEFT_IN_FULL_SCOPE.api names packages/api/emails/, which no listed line reads']);
  // And each package's manifest, which every job reads, is always kept out.
  assert.deepEqual(wrong({}, { ...left, web: [] }), ['LEFT_IN_FULL_SCOPE.web does not name packages/web/package.json, which every job reads']);
});

test('neither package reads the other beyond what the rule keeps out of both paths: no line that could is new', () => {
  const inside = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(inside.stdout.trim(), 'true', 'this test reads the tracked files, so it needs the git checkout');
  const found = new Map([...crossReadCandidates(ROOT, 'web'), ...crossReadCandidates(ROOT, 'api')]);
  const gone = goneCandidates(found);
  assert.deepEqual(gone, [], `These listed lines are no longer in their files:\n  ${gone.join('\n  ')}\n`
    + 'Take them off the list in .github/scripts/package-scope.known-reads.json. A line that is listed and gone would be passed unseen '
    + 'if its words came back as a read. If it was the last reader of a path, take that path out of LEFT_IN_FULL_SCOPE too.');
  const unreviewed = unreviewedCandidates(found);
  assert.deepEqual(unreviewed, [], 'These lines could be one package reading the other: they name the other package or the packages folder, '
    + `climb to the other package by a relative path, or name git as a program. Nobody has looked at them yet:\n  ${unreviewed.join('\n  ')}\n`
    + 'A pull request that changes only the web app skips the API\'s jobs, and one that changes only the API skips the web app\'s tests, '
    + 'the browser jobs and the GPU scope job, so neither side\'s jobs may read what the other side\'s pull request can change.\n'
    + 'If a line is such a read, name the file or folder it reads in LEFT_IN_FULL_SCOPE in .github/scripts/package-scope.mjs, so that a change '
    + 'to it runs every job, and list the line in .github/scripts/package-scope.known-reads.json with that path under `reads`.\n'
    + 'If it is not (a message, a word that is not a path, a script no job runs), list the line there as it is written, with the reason.');
});

const trackedUnder = (paths, cwd = ROOT) => {
  const listed = spawnSync('git', ['ls-files', '-z', '--', ...paths], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(listed.status, 0, listed.stderr);
  return listed.stdout.split('\u0000').filter(Boolean);
};

test('every path the rule keeps out of both paths is in the tracked tree', () => {
  // The rule compares names, and the list above is only held to agree with the rule. A folder
  // written without its slash, or a name misspelt the same in both, would keep nothing out.
  for (const [side, lefts] of Object.entries(LEFT_IN_FULL_SCOPE)) {
    for (const left of lefts) {
      const tracked = trackedUnder([left]);
      if (left.endsWith('/')) assert.ok(tracked.length > 0 && tracked.every((path) => path.startsWith(left)), `LEFT_IN_FULL_SCOPE.${side}: ${left} holds no tracked file`);
      else assert.deepEqual(tracked, [left], `LEFT_IN_FULL_SCOPE.${side}: ${left} is not one tracked file (a folder is written with a slash at its end)`);
    }
  }
});

// The kinds of file that are binary and hold no code: pictures, sound, film, fonts, models and
// splats, and a few others. A new kind of asset is added here when the first file of it arrives.
const BINARY_KIND = /\.(?:png|jpe?g|webp|gif|avif|ico|bmp|tiff?|heic|mp3|wav|ogg|m4a|flac|aac|opus|mp4|webm|mov|woff2?|ttf|otf|eot|glb|bin|sog|splat|ply|spz|ksplat|ktx2|hdr|exr|basis|drc|pdf|zip|gz|br|wasm)$/iu;

/** The first bytes of a file: as many as git looks at to tell a binary file from a text one. */
function startOf(path, length = 8000) {
  const handle = openSync(path, 'r');
  try { const buffer = Buffer.alloc(length); return buffer.subarray(0, readSync(handle, buffer, 0, length, 0)); } finally { closeSync(handle); }
}

/**
 * The tracked files under `paths` that the search does not read, because git takes them for
 * binary: by their content (a zero byte near the start) or because an attributes file says so.
 *
 * Which files git reads as text is asked by naming the files WITHOUT words that no file holds
 * (`-L`). That names an empty file and a file of one line end too, which a listing of the
 * files with any line does not do in every version of git.
 */
function passedOverAsBinary(cwd, paths) {
  const read = spawnSync('git', ['grep', '-I', '-L', '-z', '-F', '-e', WORDS_NO_FILE_HOLDS, '--', ...paths], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  // Git's answer of 0 or 1 says only whether it named a file; anything else is a failure to search.
  assert.ok((read.status === 0 || read.status === 1) && read.stderr === '', `git grep failed: ${read.stderr}`);
  const readable = new Set(read.stdout.split('\u0000').filter(Boolean));
  return trackedUnder(paths, cwd).filter((path) => !readable.has(path));
}

/** Of those, the ones that could hold code: not of a kind that is binary, or not binary by their content. */
const wronglyPassedOver = (cwd, paths) => passedOverAsBinary(cwd, paths).filter((path) => !BINARY_KIND.test(path) || !startOf(join(cwd, path)).includes(0));

test('git passes over binary files and files an attributes file marks, and no other: an empty file and a file of one line end are read', (t) => {
  // On a scratch repository, so that the version of git on the machine that runs this proves it.
  const repo = repository('package-binary-'); t.after(repo.cleanup);
  repo.commit({
    'packages/web/src/code.ts': 'export const one = 1;\n',
    'packages/web/src/no-newline.ts': 'export const two = 2;',
    'packages/web/src/empty.ts': '',
    'packages/web/src/placeholder/.gitkeep': '\n',
    'packages/web/src/three-lines.txt': '\n\n\n',
    'packages/web/src/windows.ts': 'export const three = 3;\r\n',
    'packages/web/public/picture.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]),
    // A zero byte makes git take a stylesheet for binary, and with it the path it holds.
    'packages/web/src/styles/hidden.scss': '/* \u0000 */ #logo { background: url("../../../api/assets/logo.svg"); }\n',
    // An attributes file does the same to a script with no zero byte in it.
    'packages/web/src/marked.ts': 'const text = readFileSync("../api/src/server.ts", "utf8");\n',
    'packages/web/.gitattributes': 'src/marked.ts -diff\n',
    // A picture by its name that is text by its content.
    'packages/web/public/not-a-picture.png': 'const text = readFileSync("../api/src/server.ts", "utf8");\n',
    'packages/web/public/.gitattributes': 'not-a-picture.png binary\n',
  }, 'text files and binary files');
  assert.deepEqual(passedOverAsBinary(repo.root, ['packages/web']).sort(),
    ['packages/web/public/not-a-picture.png', 'packages/web/public/picture.png', 'packages/web/src/marked.ts', 'packages/web/src/styles/hidden.scss']);
  // The picture is the one file of the four that may be passed over.
  assert.deepEqual(wronglyPassedOver(repo.root, ['packages/web']).sort(),
    ['packages/web/public/not-a-picture.png', 'packages/web/src/marked.ts', 'packages/web/src/styles/hidden.scss']);
  // And the search itself does not see the reads in the three, which is why they are refused.
  assert.deepEqual(linesOf(crossReadCandidates(repo.root, 'web')), {});
});

test('the search reads every text file of both packages: git passes none over as binary', () => {
  // The search leaves binary files out (`git grep -I`). A file that holds code and is passed
  // over could hold a read the search never sees. So every tracked file the search passes over
  // must be of a kind that is binary, and binary by its content.
  const searched = [...SEARCHED.web, ...SEARCHED.api];
  assert.ok(passedOverAsBinary(ROOT, searched).length > 0 && trackedUnder(searched).length > 1000, 'the two packages hold text files and binary files');
  assert.deepEqual(wronglyPassedOver(ROOT, searched), [], 'The search for one package reading the other passes these files over as binary. Each is of a '
    + 'kind that could hold code, or is text by its content, so a read in it would never be seen.\n'
    + 'If the file is a new kind of binary asset, add its ending to BINARY_KIND in .github/scripts/package-scope.test.mjs.\n'
    + 'If it holds code or text, find why git takes it for binary: an attributes file that marks it (take the mark off), or a zero '
    + 'byte in its first 8,000 bytes (an encoding other than UTF-8, or a stray byte).');
});

/** The tracked files under `paths` that the search reads, asked of git by the search's own call. */
function filesSearched(cwd, paths) {
  const read = searchGit(cwd, paths);
  assert.ok((read.status === 0 || read.status === 1) && read.stderr === '', `git grep failed: ${read.stderr}`);
  return read.stdout.split('\u0000').filter(Boolean);
}

test('the search reads every tracked text file of both packages and the Dockerfile, markdown alone left out', () => {
  // The search could be narrowed (a folder or a kind of file left out, at its roots or in its
  // call of git) and every fixture still pass. So its roots are said again here, and what it
  // reads is held to the tracked tree: every file under them that git does not pass over as
  // binary, less markdown, and no other file.
  assert.deepEqual(SEARCHED, { web: ['packages/web'], api: ['packages/api', 'Dockerfile'] });
  for (const side of ['web', 'api']) {
    const searched = new Set(filesSearched(ROOT, SEARCHED[side]));
    const binary = new Set(passedOverAsBinary(ROOT, SEARCHED[side]));
    const owed = new Set(trackedUnder(SEARCHED[side]).filter((path) => !binary.has(path) && !path.endsWith('.md')));
    assert.ok(owed.size > 100, `${side}: its text files`);
    // Only the first few of either kind are shown: the lists are long.
    assert.deepEqual({ notSearched: [...owed].filter((path) => !searched.has(path)).slice(0, 10), searchedBeyond: [...searched].filter((path) => !owed.has(path)).slice(0, 10) },
      { notSearched: [], searchedBeyond: [] }, `the files the search for one package reading the other reads on the ${side} side`);
  }
});

/**
 * The sources each COPY or ADD of a Dockerfile takes from the build context, its other
 * instructions, and the copies it takes from anything but one of its own stages.
 */
function dockerfileInstructions(text) {
  const joined = text.split('\r\n').join('\n').replace(/\\\n/gu, ' ');
  const contextSources = [], others = [], fromElsewhere = [], stages = [];
  for (const line of joined.split('\n').map((row) => row.trim())) {
    if (line === '' || line.startsWith('#')) continue;
    // Each FROM opens a stage, known by its number and, where it has one, by its name.
    const stage = /^FROM\s+(?:--\S+\s+)*\S+(?:\s+AS\s+(\S+))?\s*$/iu.exec(line);
    if (stage !== null) stages.push((stage[1] ?? '').toLowerCase());
    const copy = /^(?:COPY|ADD)\s+(.+)$/iu.exec(line);
    if (copy === null) { others.push(line); continue; }
    const words = copy[1].split(/\s+/u);
    const flags = words.filter((word) => word.startsWith('--'));
    const paths = words.filter((word) => !word.startsWith('--'));
    assert.ok(paths.length >= 2 && !copy[1].includes('['), `a COPY this test can read: ${line}`);
    const from = flags.map((flag) => /^--from=(.*)$/iu.exec(flag)?.[1]).find((value) => value !== undefined);
    if (from !== undefined) {
      // Taken from a stage of this file, which holds its base and what its own instructions put
      // there. Any other name is a build context or an image, and could hold anything. A stage's
      // base is an image too, unless the build line names a context for it, and a context named
      // there would also stand in for a stage of its name: the workflow test below refuses one.
      const aStage = /^\d+$/u.test(from) ? Number(from) < stages.length : from !== '' && stages.includes(from.toLowerCase());
      if (!aStage) fromElsewhere.push(line);
      continue;
    }
    contextSources.push(...paths.slice(0, -1));
  }
  return { contextSources, others, fromElsewhere };
}

/**
 * Whether a source a Dockerfile copies from the build context takes any of the web app with it:
 * false, 'its manifest' for exactly that one file, or true. A source that is not a plain path
 * (a glob, a variable, a climb) could take anything, so it counts as taking it.
 */
function takesTheWebApp(source) {
  if (!/^[A-Za-z0-9._/-]+$/u.test(source)) return true;
  // Docker reads a source from the root of the build context, with or without a slash at its
  // start, and a climb cannot leave that root. The empty path is the whole context.
  const path = posix.normalize(`/${source}`).slice(1).replace(/\/$/u, '').toLowerCase();
  if (path === '' || path === 'packages') return true;
  if (path === 'packages/web/package.json') return 'its manifest';
  return path === 'packages/web' || path.startsWith('packages/web/');
}

test('the API image takes nothing of the web app but its manifest', () => {
  const { contextSources, others, fromElsewhere } = dockerfileInstructions(readFileSync(join(ROOT, 'Dockerfile'), 'utf8'));
  assert.ok(contextSources.length > 0);
  for (const source of contextSources) assert.equal(takesTheWebApp(source), source === 'packages/web/package.json' ? 'its manifest' : false, source);
  // The search above lists this line, and the rule keeps this one file out of the web path.
  assert.deepEqual(contextSources.filter((source) => takesTheWebApp(source) !== false), ['packages/web/package.json']);
  assert.ok(LEFT_IN_FULL_SCOPE.web.includes('packages/web/package.json'));
  // The check itself, on the spellings a copy of the web app could be written in.
  for (const source of ['.', './', '..', 'packages', 'packages/', './packages', './packages/', 'packages/.', 'packages/./', 'packages/web', './packages/web/',
    'packages/./web', 'packages/web/src', './packages/web/scripts', 'packages/web/package.json/..', 'packages/api/../web', 'packages/*/package.json',
    'packages/we?', '${SRC}', '$SRC', 'Packages/Web', 'PACKAGES', 'packages\\web', 'packages/web/tsconfig.json',
    // From the root of the build context, written with a slash at its start.
    '/', '//', '/.', '/..', '/packages', '/packages/', '/./packages', '//packages//web', '/packages/web/scripts', '../packages', '../..', 'packages/../packages'])
    assert.equal(takesTheWebApp(source), true, source);
  for (const source of ['./packages/web/package.json', 'packages/./web/package.json', 'packages/web/package.json', '/packages/web/package.json'])
    assert.equal(takesTheWebApp(source), 'its manifest', source);
  for (const source of ['package.json', 'pnpm-lock.yaml', 'patches', './patches/', 'packages/types', 'packages/api', './packages/api/package.json',
    'packages/webhooks', 'tools/reconstruction-foundry', 'tsconfig.base.json', '/package.json', '/packages/api', '/packages/types/'])
    assert.equal(takesTheWebApp(source), false, source);
  // A build step that mounts the build context could read any of it without a COPY.
  assert.deepEqual(others.filter((line) => /--mount\b/iu.test(line)), []);
  // A copy from anything but a stage of this file (a named build context, an image) could hold the web app unseen.
  assert.deepEqual(fromElsewhere, []);
  // The parser itself: a continued COPY, a copy from another stage, flags, and a mount are told apart.
  const parsed = dockerfileInstructions('FROM node AS build\n# COPY . .\nCOPY --chown=app:app a.json \\\n  b/ ./dest/\nCOPY --from=build /app/packages/web ./web\nADD packages ./packages\nRUN --mount=type=bind,target=/src ls /src\n');
  assert.deepEqual(parsed, { contextSources: ['a.json', 'b/', 'packages'], others: ['FROM node AS build', 'RUN --mount=type=bind,target=/src ls /src'], fromElsewhere: [] });
  // A --from names a stage declared above it, by its name in any letter case or by its number; anything else is told.
  const staged = dockerfileInstructions('FROM node:22 AS deps\nFROM --platform=linux/amd64 node:22 as Build\nCOPY --from=deps /a ./a\nCOPY --from=BUILD /b ./b\nCOPY --from=0 /c ./c\nCOPY --from=1 /d ./d\n'
    + 'COPY --from=2 /e ./e\nCOPY --from=web src/lib/shared ./shared\nCOPY --from=node:22 /usr/bin/x ./x\nCOPY --from=late /f ./f\nFROM scratch AS late\nCOPY --from=late /g ./g\n');
  assert.deepEqual(staged.fromElsewhere, ['COPY --from=2 /e ./e', 'COPY --from=web src/lib/shared ./shared', 'COPY --from=node:22 /usr/bin/x ./x', 'COPY --from=late /f ./f']);
  assert.deepEqual(staged.contextSources, []);
  // An empty --from names no stage, even where a stage has no name.
  assert.deepEqual(dockerfileInstructions('FROM node:22\nCOPY --from= /a ./a\n').fromElsewhere, ['COPY --from= /a ./a']);
});

/** The lines of workflow files as `name: line`: a command continued over lines is put on one, and empty lines are left out. */
const workflowCommands = (files) => files.flatMap(([name, text]) => text.split('\r\n').join('\n').replace(/\\\n[ \t]*/gu, '').split('\n')
  .map((line) => line.trim()).filter((line) => line !== '').map((line) => `${name}: ${line}`));
/** Whether a line of a workflow names a build context beside the one the build is given: the flag, or an action's input. */
const namesABuildContext = (line) => /build-context/iu.test(line);
/** Whether a line of a workflow builds an image: docker's build, buildx, bake or compose, or an action that does. */
const buildsAnImage = (line) => /\bdocker\s+(?:buildx\s+)?(?:build|bake)\b|\bdocker[- ]compose\b.*\bbuild\b|\bdocker\/(?:build-push|bake)-action\b/u.test(line);
/** Whether a build command names a Dockerfile of its own. */
const namesAnotherDockerfile = (line) => /(?:^|\s)(?:-f|--file)(?:\s|=)/u.test(line);

test('no workflow builds an image with a build context of another name', () => {
  // The test above trusts a copy from a stage of the Dockerfile. A build context named on the
  // build line (`--build-context web=packages/web`, or an action's `build-contexts`) would stand
  // in for a stage of that name, or be the base of one, and its files would be copied unseen.
  const folder = join(ROOT, '.github', 'workflows');
  const lines = workflowCommands(readdirSync(folder).filter((name) => /\.ya?ml$/u.test(name)).map((name) => [name, readFileSync(join(folder, name), 'utf8')]));
  assert.deepEqual(lines.filter(namesABuildContext), []);
  // The image is built in one place, by plain `docker build`, from the root of the checkout and
  // the Dockerfile there. Another builder (buildx, bake, compose) keeps its contexts where this
  // test does not read, and another Dockerfile would not be the one the tests above hold.
  const builds = lines.filter(buildsAnImage);
  assert.equal(builds.length, 1, builds.join('\n'));
  assert.match(builds[0], /^ci\.yml: docker build .* \.$/u);
  assert.equal(namesAnotherDockerfile(builds[0]), false, builds[0]);
  // The three checks themselves, on lines no workflow holds.
  const probe = workflowCommands([['x.yml', 'run: |\r\n  docker build \\\r\n    --build-context web=packages/web \\\r\n    -t api .\r\n']]);
  assert.deepEqual(probe, ['x.yml: run: |', 'x.yml: docker build --build-context web=packages/web -t api .']);
  assert.deepEqual(probe.filter(namesABuildContext), ['x.yml: docker build --build-context web=packages/web -t api .']);
  for (const line of ['x.yml: docker build -t api .', 'x.yml: docker buildx build -t api .', 'x.yml: docker buildx bake', 'x.yml: docker compose build api', 'x.yml: docker-compose build',
    'x.yml: uses: docker/build-push-action@v6', 'x.yml: uses: docker/bake-action@v5']) assert.equal(buildsAnImage(line), true, line);
  for (const line of ['x.yml: docker image inspect "$(cat id.txt)"', 'x.yml: pnpm build', 'x.yml: docker run --rm api']) assert.equal(buildsAnImage(line), false, line);
  for (const line of ['docker build -f other.Dockerfile .', 'docker build --file other.Dockerfile .', 'docker build --file=other.Dockerfile .']) assert.equal(namesAnotherDockerfile(line), true, line);
  assert.equal(namesAnotherDockerfile('docker build --platform linux/amd64 --iidfile out/id.txt .'), false);
  assert.equal(namesABuildContext('docker build --build-context web=packages/web -t api .'), true);
  assert.equal(namesABuildContext('build-contexts: |'), true);
  assert.equal(namesABuildContext('docker build --platform linux/amd64 -t api .'), false);
});
