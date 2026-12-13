import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
  assert.deepEqual(web, { scope: 'web', reason: 'every changed file is a plain file of the web app', outside: [] });
  const api = packageScope([modified('packages/api/src/server.ts'), added('packages/api/drizzle/0200_new.sql'), deleted('packages/api/src/old.ts')]);
  assert.deepEqual(api, { scope: 'api', reason: 'every changed file is a plain file of the API', outside: [] });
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
  // Each package's manifest is read by every job's install, so a change to it alone is full scope.
  const manifest = repo.commit({ 'packages/web/package.json': '{ "name": "web", "scripts": {} }\n' }, 'the web manifest');
  assert.deepEqual(decideFromGit(locked, manifest, repo.root).outside, [modified('packages/web/package.json')]);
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
  // The real GPU scope rule on a plain API change: no GPU run, so the API path.
  assert.equal(decideFromGit(first, plain, repo.root).scope, 'api');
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
  for (const answer of [{ required: true }, { required: 'false' }, { required: null }, {}, null, undefined, false, 'false'])
    assert.equal(decideFromGit(first, plain, repo.root, () => answer).scope, 'full', JSON.stringify(answer));
  const broken = decideFromGit(first, plain, repo.root, () => { throw new Error('no answer'); });
  assert.deepEqual({ scope: broken.scope, reason: broken.reason }, { scope: 'full', reason: 'the GPU scope rule could not decide: no answer' });
  // The web path does not ask: its browser jobs and the release gate all run, GPU run included.
  const twin = repo.commit({ 'packages/web/src/twin/tour.ts': 'export const tour = 1;\n' }, 'the tour');
  assert.equal(decideFromGit(shader, twin, repo.root, () => { throw new Error('not asked'); }).scope, 'web');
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
// relative path that climbs to it), names the packages folder (by itself, at the end of a path,
// or in a glob or pattern), globs upward out of its folder, starts git as a program, or asks
// git for its tracked files or the top of the repository. The Dockerfile is searched with the
// API, whose image it builds.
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
// A search cannot find a walk that names nothing, or a path put together from parts it does not
// know. Review holds those. What the jobs really open was also measured once on the hosted
// runners (T-868's record says how); this search is what keeps it true.
const OTHER = Object.freeze({ web: 'api', api: 'web' });
const SEARCHED = Object.freeze({ web: ['packages/web'], api: ['packages/api', 'Dockerfile'] });
const QUOTES = '"\'`';
const QUOTE = `[${QUOTES}]`;
const AFTER_NAME = '([^A-Za-z0-9_-]|$)';
const namedForms = (other) => [
  String.raw`packages[\\/]+${other}${AFTER_NAME}`, // the other package, by its folder
  `@omnitwin/${other}${AFTER_NAME}`, // the other package, by its name
  `${QUOTE}${other}${QUOTE}`, // its folder as a path segment by itself
  `${QUOTE}${other}[\\\\/]`, // its folder at the start of a quoted path
  `${QUOTE}packages[\\\\/]*${QUOTE}`, // the packages folder as a path segment by itself
  `[\\\\/]packages[\\\\/]*${QUOTE}`, // a path that ends at the packages folder
  String.raw`packages[\\/]+[*{$(]`, // a glob or a pattern under the packages folder
  String.raw`\.\.[\\/]+[*{]`, // a glob that climbs out of its folder
  `${QUOTE}git${QUOTE}`, // git started as a program, whatever is asked of it
  'ls-files|ls-tree|show-toplevel|show-cdup|git[^A-Za-z0-9]+grep', // git asked for its tracked files, or for the top of the repository
].join('|');
const climbForm = (other) => String.raw`\.\.[\\/]+${other}([\\/]|${QUOTE}|[[:space:]]|$)`; // a relative path that climbs to it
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

/** The lines of the tracked files under `paths` (markdown left out) that match `pattern`, as `{ path, line, text }`. */
function grep(cwd, pattern, paths) {
  const listed = spawnSync('git', ['grep', '-I', '-n', '-z', '-E', pattern, '--', ...paths, ':(exclude,glob)**/*.md'],
    { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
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
  const climbs = [...text.matchAll(new RegExp(`([${QUOTES}])((?:\\.{1,2}[\\\\/]+)*\\.\\.[\\\\/]+${other}(?:[\\\\/][^${QUOTES}]*)?)\\1`, 'gu'))];
  if (climbs.length === 0 || !path.startsWith(own)) return false;
  // A climb the pattern above did not take whole (one with no closing quote on the line, say) is left for a person.
  if (climbs.length !== [...text.matchAll(new RegExp(`\\.\\.[\\\\/]+${other}(?:[\\\\/${QUOTES}\\s]|$)`, 'gu'))].length) return false;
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
    'packages/web/index.html': [2],
    'packages/web/scripts/joined.mjs': [1, 2, 3, 4, 5, 7],
    'packages/web/scripts/segments.mjs': [1],
    'packages/web/scripts/walk.mjs': [1, 2, 3, 4, 5],
    'packages/web/src/__tests__/guard.test.ts': [1],
    'packages/web/src/lib/comments.ts': [1, 2, 8, 11, 13],
    'packages/web/src/lib/fields.ts': [2],
    'packages/web/src/lib/names.ts': [1, 2],
    'packages/web/src/pages/Loose.tsx': [1, 2],
    'packages/web/src/pages/__tests__/far.test.ts': [1],
    'packages/web/src/pages/__tests__/sheet.test.tsx': [1],
    'packages/web/src/styles/logo.css': [1],
  });
  assert.deepEqual(linesOf(crossReadCandidates(repo.root, 'api')), {
    'Dockerfile': [1],
    'packages/api/scripts/fonts.py': [1],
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
  assert.deepEqual(unreviewedCandidates(found, known), ['packages/api/scripts/fonts.py:1: """Copies packages/web/src/fonts."""',
    'packages/api/src/__tests__/tokens.test.ts:1: const css = readFileSync("../web/src/styles/tokens.css", "utf8");', 'packages/api/src/scripts/assets.ts:2: "packages",']);
  assert.deepEqual(goneCandidates(found, known), ['packages/api/scripts/fonts.py: """Copies packages/web/src/styles."""']);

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

test('the list of lines that have been looked at says why for every file, and every read it names is kept out of both paths', () => {
  const named = { web: new Set(), api: new Set() };
  for (const [path, entry] of Object.entries(KNOWN_READS)) {
    const side = sideOfFile(path);
    assert.ok(side !== null, `${path}: a file of the web app, of the API, or the Dockerfile`);
    assert.ok(typeof entry.why === 'string' && entry.why.length >= 20, `${path}: a reason`);
    assert.ok(Array.isArray(entry.lines) && entry.lines.length > 0 && entry.lines.every((line) => typeof line === 'string' && line === line.trim() && line !== ''), `${path}: its lines`);
    assert.deepEqual(Object.keys(entry).filter((key) => !['why', 'reads', 'lines'].includes(key)), [], `${path}: no other key`);
    if (entry.reads === undefined) continue;
    assert.ok(Array.isArray(entry.reads) && entry.reads.length > 0, `${path}: what it reads`);
    // A file of one side reads the other side's package, and the rule must name exactly that path.
    for (const read of entry.reads) {
      assert.ok(LEFT_IN_FULL_SCOPE[OTHER[side]].includes(read), `${path} reads ${read}, which LEFT_IN_FULL_SCOPE.${OTHER[side]} in package-scope.mjs does not name`);
      assert.equal(packageSideOf(read.endsWith('/') ? `${read}any-file.ts` : read), null, read);
      named[OTHER[side]].add(read);
    }
  }
  // And nothing is kept out without a reader that the list names: when the last reader of a path goes, so does the path.
  for (const [side, lefts] of Object.entries(LEFT_IN_FULL_SCOPE))
    assert.deepEqual(lefts.filter((left) => left !== READ_BY_EVERY_JOB[side] && !named[side].has(left)), [], `LEFT_IN_FULL_SCOPE.${side}: paths no listed line reads`);
  assert.ok(LEFT_IN_FULL_SCOPE.web.includes(READ_BY_EVERY_JOB.web) && LEFT_IN_FULL_SCOPE.api.includes(READ_BY_EVERY_JOB.api));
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
    + `climb to the other package by a relative path, or start git. Nobody has looked at them yet:\n  ${unreviewed.join('\n  ')}\n`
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
// Words no file holds: asked for the files WITHOUT them, git names every file it reads as text.
const WORDS_NO_FILE_HOLDS = ['no', 'file', 'holds', 'this', 'line', '7f3a9c'].join('-');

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

/** The sources each COPY or ADD of a Dockerfile takes from the build context, and its other instructions. */
function dockerfileInstructions(text) {
  const joined = text.split('\r\n').join('\n').replace(/\\\n/gu, ' ');
  const contextSources = [], others = [];
  for (const line of joined.split('\n').map((row) => row.trim())) {
    if (line === '' || line.startsWith('#')) continue;
    const copy = /^(?:COPY|ADD)\s+(.+)$/iu.exec(line);
    if (copy === null) { others.push(line); continue; }
    const words = copy[1].split(/\s+/u);
    const flags = words.filter((word) => word.startsWith('--'));
    const paths = words.filter((word) => !word.startsWith('--'));
    assert.ok(paths.length >= 2 && !copy[1].includes('['), `a COPY this test can read: ${line}`);
    if (flags.some((flag) => /^--from=/iu.test(flag))) continue;
    contextSources.push(...paths.slice(0, -1));
  }
  return { contextSources, others };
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
  const { contextSources, others } = dockerfileInstructions(readFileSync(join(ROOT, 'Dockerfile'), 'utf8'));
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
  // The parser itself: a continued COPY, a copy from another stage, flags, and a mount are told apart.
  const parsed = dockerfileInstructions('FROM node AS build\n# COPY . .\nCOPY --chown=app:app a.json \\\n  b/ ./dest/\nCOPY --from=build /app/packages/web ./web\nADD packages ./packages\nRUN --mount=type=bind,target=/src ls /src\n');
  assert.deepEqual(parsed, { contextSources: ['a.json', 'b/', 'packages'], others: ['FROM node AS build', 'RUN --mount=type=bind,target=/src ls /src'] });
});
