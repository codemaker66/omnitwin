import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { FOLDER, OWN, problemsIn, readManifest, report } from '../../packages/studio/check/check.mjs';

// packages/studio holds the code of one build of Studio, unchanged (packages/studio/README.md).
// It has no package.json on purpose: pnpm, and with it lint, typecheck, build and test, then pass
// it by, and the lockfile says nothing of it. So its own check has to run here.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MANIFEST = readManifest();

test('every file of Studio is as it was in the build it was copied from, and nothing else is in the folder', () => {
  assert.deepEqual(problemsIn(FOLDER, MANIFEST), []);
});

test('a changed byte, changed line ends, a missing file, a link and a file too many are each refused', (t) => {
  const parent = mkdtempSync(join(tmpdir(), 'studio-package-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const folder = join(parent, 'studio');
  cpSync(FOLDER, folder, { recursive: true });
  assert.deepEqual(problemsIn(folder, MANIFEST), [], 'the copy itself');
  const after = (path, change) => {
    const whole = readFileSync(join(folder, path));
    change(join(folder, path), whole);
    const found = problemsIn(folder, MANIFEST);
    writeFileSync(join(folder, path), whole);
    return found;
  };
  // One bit of one byte, at the start, in the middle and at the end.
  for (const at of [0, 0.5, 1]) assert.deepEqual(after('app.js', (file, whole) => {
    const other = Buffer.from(whole);
    other[Math.round(at * (whole.length - 1))] ^= 1;
    writeFileSync(file, other);
  }), ['changed: app.js (the same length, other bytes)']);
  // Some of Studio's files mix both kinds of line end. Git, an editor or a formatter would make them one.
  const { bytes } = MANIFEST.files.find(({ path }) => path === 'craft/saloon.js');
  const [line] = after('craft/saloon.js', (file, whole) => writeFileSync(file, whole.toString('utf8').replaceAll('\r\n', '\n')));
  assert.match(line, new RegExp(`^changed: craft/saloon\\.js \\(\\d+ bytes, not ${bytes}\\)$`, 'u'));
  assert.deepEqual(after('vendor/LICENSE', (file) => rmSync(file)), ['missing: vendor/LICENSE']);
  assert.deepEqual(after('THIRD-PARTY-NOTICES.md', (file) => rmSync(file)), ['missing: THIRD-PARTY-NOTICES.md']);
  // A link in place of a file, of Studio's or of the folder's own, is refused and not read through.
  // A junction needs no special right on Windows; elsewhere it is an ordinary link to a folder.
  for (const path of ['app.js', 'THIRD-PARTY-NOTICES.md']) {
    const file = join(folder, path);
    const whole = readFileSync(file);
    rmSync(file);
    symlinkSync(join(folder, 'vendor'), file, 'junction');
    assert.deepEqual(problemsIn(folder, MANIFEST), [`not a plain file: ${path}`]);
    rmSync(file);
    writeFileSync(file, whole);
  }
  // A package.json would make the folder a workspace package; a file that was left out has to be listed as here first.
  for (const path of ['package.json', 'craft/new.js', 'stills/index.html']) {
    writeFileSync(join(folder, path), '{}\n');
    assert.deepEqual(problemsIn(folder, MANIFEST), [`not in the manifest: ${path}`]);
    rmSync(join(folder, path));
  }
  assert.deepEqual(problemsIn(folder, MANIFEST), [], 'the copy, put back as it was');
});

test('a code file cannot be let in by writing its new hash into the manifest', () => {
  const edited = structuredClone(MANIFEST);
  edited.files.find(({ path }) => path === 'app.js').sha256 = '0'.repeat(64);
  assert.ok(problemsIn(FOLDER, edited).includes(`the manifest's rows for code files are not those of build ${MANIFEST.build.slice(0, 8)}`));
  const twice = structuredClone(MANIFEST);
  twice.elsewhere[0].files.push(twice.files[0]);
  assert.deepEqual(problemsIn(FOLDER, twice), [`listed twice in the manifest: ${twice.files[0].path}`]);
});

test('the report says what was left out and why, and what of the build is kept elsewhere', () => {
  const said = report(MANIFEST, []);
  for (const { what, why, files } of MANIFEST.leftOut) {
    assert.ok(why.length >= 20 && files.length > 0, what);
    assert.ok(said.includes(what) && said.includes(why), what);
  }
  for (const { what, files } of MANIFEST.elsewhere) assert.ok(files.length > 0 && said.includes(what), what);
  assert.ok(report(MANIFEST, ['missing: app.js']).includes('missing: app.js'));
});

test('the README names the build, the day it was read and the number of its files that are here', () => {
  const readme = readFileSync(join(FOLDER, 'README.md'), 'utf8');
  const day = new Date(`${MANIFEST.readOn}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  assert.ok(readme.includes(`\`${MANIFEST.build.slice(0, 8)}\`, read on ${day}`), `build ${MANIFEST.build.slice(0, 8)}, read on ${day}`);
  assert.ok(readme.includes(`The ${MANIFEST.files.length} text files of that build`), `${MANIFEST.files.length} files`);
});

// When the build was read, nothing hosted the pictures, figures, films and fonts of the build: only Studio's own local
// server, on the computer it is built on, served them to Studio (the web app serves 18 of the same pictures from its
// own folder). Until that changes, the folder's own text says where they are and never that they are hosted. The
// change that puts them on hosting changes this case together with that text.
test('the folder\'s own words do not say that the files kept elsewhere are hosted', () => {
  const hosting = /\bhost(?:s|ed|ing)?\b/iu;
  const lines = OWN.filter((path) => path !== 'check/manifest.json').flatMap((path) => readFileSync(join(FOLDER, path), 'utf8')
    .split('\n').flatMap((line, index) => (hosting.test(line) ? [`${path}:${index + 1}: ${line.trim()}`] : [])));
  // The manifest's own words are its keys, what it is about and what each group is; its paths are the build's file names.
  const groups = [...MANIFEST.leftOut, ...MANIFEST.elsewhere];
  const words = [...Object.keys(MANIFEST), MANIFEST.about, ...groups.flatMap((group) => [...Object.keys(group), group.what, group.why ?? ''])];
  assert.deepEqual([...lines, ...words.filter((word) => hosting.test(word)).map((word) => `check/manifest.json: ${word}`)], []);
});

test('Git changes no byte of the folder, on any system', () => {
  const asked = ['text', 'eol', 'filter', 'ident', 'working-tree-encoding'];
  const paths = MANIFEST.files.map(({ path }) => `packages/studio/${path}`);
  const run = spawnSync('git', ['check-attr', '-z', '--stdin', ...asked], { cwd: ROOT, input: paths.join('\0'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr);
  const fields = run.stdout.split('\0').slice(0, -1);
  assert.equal(fields.length, paths.length * asked.length * 3);
  const kept = { text: 'unset' };
  for (let index = 0; index < fields.length; index += 3) {
    const [path, name, value] = fields.slice(index, index + 3);
    assert.equal(value, kept[name] ?? 'unspecified', `${path}: ${name}`);
  }
});
