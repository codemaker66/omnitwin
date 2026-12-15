import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findingsBeforePush, findingsBetween, newlyNamed, privateFoldersIn, report } from './public-lines.mjs';
import { repository } from './scope-test-repository.mjs';

// Every sample that the rule refuses is put together from parts, so that this file passes the rule itself.
const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'public-lines.mjs');
const D = 'D' + ':', C = 'C' + ':', HOME = 'User' + 's', USERS = HOME.toLowerCase();
const kinds = (line) => privateFoldersIn(line).map(({ kind }) => kind);
const places = (rows) => rows.map(({ commit, path, line, column, kind }) => [...(commit === undefined ? [] : [commit]), ...(path === undefined ? [] : [path]), line, column, kind]);

test("a person's home folder is refused in every form", () => {
  for (const line of [
    `saved to ${C}/${HOME}/alex/notes`, `"${C}\\\\${HOME}\\\\alex\\\\notes"`, `${C}\\${HOME}\\alex`, `file:///${C}/${HOME}/alex/app.mjs`, `packages/web/${C}/${HOME}/alex/report`,
    `${C}\\${USERS}\\alex`, `"${C.toLowerCase()}/${USERS}/alex"`,
    `/c/${HOME}/alex/work`, `/c/${USERS}/alex/work`, `/mnt/c/${HOME}/alex/work`, `/${HOME}/alex/Desktop`, `file:///${HOME}/alex/app.mjs`, `scp box:/${HOME}/alex/x .`, `/${'home'}/alex/work`,
    `projects/C--${HOME}-alex-work/memory`,
  ]) assert.deepEqual(kinds(line), ['user folder'], line);
});

test("a folder on one computer's drive is refused, in either case, with either slash, mounted, and in Git Bash's form", () => {
  for (const line of [
    `evidence in ${D}/work/task-1/`, `OUT = "${D}\\\\work\\\\out"`, `${'F'}:\\films of the hall\\one`, `(${D}/x.png)`, `\`${'E'}:/films/one.mp4\``, `${D}/captures/one`, `${D}/private/one`,
    `${'d'}:\\work\\out`, `see "${'d'}:/work/out"`, `OUT=${'d'}:/work`, `/mnt/${'d'}/work/out`, `bash /${'d'}/tmp/queue/run.sh`,
    `"one line\\n${D}/work/the-next"`, `"a tab\\t${D}\\\\work"`,
  ]) assert.deepEqual(kinds(line), ['drive path'], line);
});

test('placeholders, the system\'s own folders, hosted runners and things that only look like paths pass', () => {
  for (const line of [
    'C:/path/to/capture', 'C:\\path\\to\\capture', 'C:\\\\repo\\\\packages\\\\web', 'X:/elsewhere/file', 'C:/<your folder>/x', 'C:/.../x', 'C:/…/x', 'D:/${name}/x', 'd:/path/to/x',
    'C:/Windows/System32', 'C:\\Program Files\\Git\\bin', 'C:/Users/you/project', 'C:\\Users\\<you>\\project', '/Users/runner/work', '/home/runner/work', '/home/node/app', '/home/worker/app',
    '/^Saved \\d\\d:\\d\\d$/u', 'https://example.com/d/tmp', 'http://localhost:3000/c/tmp', 'at 12:30/1', 'GET /d/tmp-notes', 'src/d/tmp/x', 'a:/b', 'ratio W:H/2', 'C: is nearly full', 'D:', 'D: /work',
    '{x:/^foo/u}', 'const re = { d: /foo/ };', '"Q:\\nWhat is it?\\nA:\\nA hall."', 'the word c:/ alone', 'd:/x', '/mnt/data/x', '/users/alex/profile', 'the Users table', '~/work/x', '%USERPROFILE%\\x',
  ]) assert.deepEqual(kinds(line), [], line);
});

test('a path is found once, whole, with the column it starts at', () => {
  assert.deepEqual(privateFoldersIn(`${C}/${HOME}/alex/a and (${D}\\\\work\\\\two.md).`), [
    { kind: 'user folder', column: 1, text: `${C.toLowerCase()}/${USERS}/alex/a` }, { kind: 'drive path', column: 22, text: `${D.toLowerCase()}/work/two.md` }]);
});

test('a path the file already held may stay when its line is edited; one it did not hold, or one more mention, is new', () => {
  const held = { number: 4, text: `| T-1 | see ${D}/work/one/ | open |` };
  const after = (...rows) => places(newlyNamed([held], rows.map(([number, text]) => ({ number, text }))));
  assert.deepEqual(after([4, `| T-1 | see ${D}/work/one/ | done |`]), []);
  assert.deepEqual(after([4, `| T-1 | see ${D}\\work\\one | done |`]), [], 'the same folder with the other slash');
  assert.deepEqual(after([4, `| T-1 | see ${D}/work/one/ and ${C}/${HOME}/alex/x | done |`]), [[4, 30, 'user folder']]);
  assert.deepEqual(after([4, held.text], [5, held.text]), [[5, 13, 'drive path']], 'one more mention');
  assert.deepEqual(after([4, `| T-1 | see ${D}/work/two/ | open |`]), [[4, 13, 'drive path']], 'another folder under the same first one');
  assert.deepEqual(newlyNamed([], [{ number: 1, text: `${D}/work/a ${D}/work/b` }]), [{ line: 1, column: 1, kind: 'drive path', mentions: 2 }], 'one row for a line, with its mentions');
});

test('the line that is blamed is the one with the new path, whatever stands above or below it', () => {
  const held = { number: 8, text: `| T-1 | see ${D}/work/one/ | open |` };
  const fresh = { number: 5, text: `new: ${D}/work/two/` };
  const edited = { number: 9, text: `| T-1 | see ${D}/work/one/ | done |` };
  assert.deepEqual(places(newlyNamed([held], [fresh, edited])), [[5, 6, 'drive path']]);
  assert.deepEqual(places(newlyNamed([held], [fresh, { number: 9, text: '| T-1 | see the notes | done |' }])), [[5, 6, 'drive path']], 'rewording the old line does not let the new one in');
  assert.deepEqual(places(newlyNamed([held], [edited, { ...fresh, number: 12 }])), [[12, 6, 'drive path']]);
});

test('git comparison: the added lines of every text file are read, with their own line numbers, and nothing else is', (t) => {
  const repo = repository('public-lines-'); t.after(repo.cleanup);
  const old = `one\nsee ${D}/work/old/\nthree\n`;
  const first = repo.commit({ 'notes/list.txt': old, 'notes/old.txt': `${old}${'the same words\n'.repeat(20)}`, 'src/app.ts': 'export const app = 1;\n' }, 'start');
  const clean = repo.commit({ 'src/app.ts': 'export const app = 2;\n', 'notes/list.txt': old.replace('three', 'four') }, 'clean');
  assert.deepEqual(findingsBetween(first, clean, repo.root), []);
  repo.git('mv', 'notes/old.txt', 'notes/a folder, moved.txt');
  const moved = repo.commit({}, 'moved');
  assert.deepEqual(findingsBetween(clean, moved, repo.root), [], 'a moved file names nothing new');
  const dirty = repo.commit({
    'notes/list.txt': `one\nsee ${D}/work/old/\nfour\nfive\nnew: ${D}/work/new/\n`,
    'notes/a folder, moved.txt': `${old}${'the same words\n'.repeat(20)}and ${C}/${HOME}/alex/x\n`,
    'src/-- a, b é.txt': `diff --git a/x b/x\n+++ ${D}/work/in-a-line\n`,
  }, 'dirty');
  assert.deepEqual(places(findingsBetween(moved, dirty, repo.root)).sort(), [
    ['notes/a folder, moved.txt', 24, 5, 'user folder'], ['notes/list.txt', 5, 6, 'drive path'], ['src/-- a, b é.txt', 2, 5, 'drive path']]);
  repo.git('rm', '--quiet', 'notes/list.txt');
  assert.deepEqual(findingsBetween(dirty, repo.commit({}, 'removed'), repo.root), [], 'taking a path out is never refused');
});

test('the command fails on a finding, begins its message with the place, never prints the path, and fails when it cannot compare', (t) => {
  const repo = repository('public-lines-'); t.after(repo.cleanup);
  const first = repo.commit({ 'notes/a.txt': 'one\n' }, 'start');
  const clean = repo.commit({ 'notes/a.txt': 'one\ntwo\n' }, 'clean');
  const dirty = repo.commit({ 'notes/a, b.txt': `x ${C}/${HOME}/alex/diary\n` }, 'dirty');
  const run = (script, ...args) => spawnSync(process.execPath, [script, ...args], { cwd: repo.root, encoding: 'utf8' });
  const passed = run(SCRIPT, '--base', first, '--head', clean);
  assert.equal(passed.status, 0, passed.stderr);
  const refused = run(SCRIPT, '--base', clean, '--head', dirty);
  assert.equal(refused.status, 1);
  // The runner logs only what stands behind the second pair of colons.
  assert.match(refused.stdout, /^::error file=notes\/a%2C b\.txt,line=1,col=3::notes\/a, b\.txt:1:3: This line names the home folder of a person's own computer \(1 mention on it\)\./mu);
  assert.match(refused.stdout, /^1 added line\(s\) name/mu);
  assert.doesNotMatch(`${refused.stdout}${refused.stderr}`, /alex|diary/u);
  for (const args of [[], ['--base', '', '--head', dirty], ['--base', '0'.repeat(40), '--head', dirty], ['--base', 'e'.repeat(40), '--head', dirty], ['--base', clean, '--head', 'HEAD'], ['--head', dirty, '--base', clean]])
    assert.notEqual(run(SCRIPT, ...args).status, 0, JSON.stringify(args));
  // Through a linked folder the script is still itself.
  const linked = join(repo.root, 'linked');
  symlinkSync(HERE, linked, 'junction');
  assert.equal(run(join(linked, 'public-lines.mjs'), '--base', clean, '--head', dirty).stdout, refused.stdout);
  // Imported by a script whose first argument is no file, it runs nothing and does not fail.
  const imported = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(SCRIPT).href)});`, 'not-a-file'], { cwd: repo.root, encoding: 'utf8' });
  assert.equal(imported.status, 0, imported.stderr);
  assert.equal(imported.stdout, '');
});

test('every place is in the log, past the ten that a step may annotate, and the count is of lines', () => {
  const findings = Array.from({ length: 12 }, (_, index) => ({ path: 'notes/list.txt', line: index + 1, column: 3, kind: 'drive path', mentions: 2 }));
  const inCi = report(findings, true);
  for (const { line } of findings) assert.ok(inCi.includes(`::notes/list.txt:${line}:3: This line names a folder on one computer's drive (2 mentions on it). The line number is that of the merged file.`), String(line));
  assert.match(inCi, /^12 added line\(s\) name/mu);
  const here = report(findings, false);
  assert.match(here, /^notes\/list\.txt:1:3: /u);
  assert.doesNotMatch(here, /::error|merged file/u);
});

test('before a push, every commit the remote does not have is read by itself, with its message', (t) => {
  const origin = repository('public-origin-'); t.after(origin.cleanup);
  const work = repository('public-work-'); t.after(work.cleanup);
  assert.throws(() => findingsBeforePush('HEAD', 'origin', work.root), 'with nothing known of the remote it cannot answer');
  const first = origin.commit({ 'notes/list.txt': `one\nsee ${D}/work/old/\n` }, `an old line, and ${D}/work/old/ in an old message`);
  const main = origin.git('rev-parse', '--abbrev-ref', 'HEAD');
  work.git('remote', 'add', 'origin', origin.root); work.git('fetch', '--quiet', 'origin'); work.git('checkout', '--quiet', '-B', 'mine', first);
  assert.deepEqual(findingsBeforePush('HEAD', 'origin', work.root), [], 'what is public already is not asked about');
  const dirty = work.commit({ 'notes/mine.txt': `a\nb ${C}/${HOME}/alex/x\n` }, 'adds a line');
  work.commit({ 'notes/mine.txt': 'a\nb\n' }, 'takes it out again');
  const told = work.commit({ 'notes/mine.txt': 'a\nb\nc\n' }, `a title\n\nkept in ${D}/work/mine/`);
  const expected = [[dirty, 'notes/mine.txt', 2, 3, 'user folder'], [told, null, 3, 9, 'drive path']];
  assert.deepEqual(places(findingsBeforePush('HEAD', 'origin', work.root)), expected);
  // The default branch moves, with such a line of its own, and is merged in.
  origin.commit({ 'notes/theirs.txt': `${D}/work/theirs/\n` }, 'theirs');
  work.git('fetch', '--quiet', 'origin'); work.git('merge', '--quiet', '--no-ff', '-m', 'merge', `origin/${main}`);
  assert.deepEqual(places(findingsBeforePush('HEAD', 'origin', work.root)), expected, "a merge does not answer for the other side's lines");
  // A line that the merge itself writes is in neither side, and is found.
  work.git('checkout', '--quiet', '-B', 'resolved', `origin/${main}`); work.git('merge', '--quiet', '--no-ff', '--no-commit', dirty);
  const resolved = work.commit({ 'notes/merged.txt': `${D}/work/in-the-merge/\n` }, 'a merge that adds a line');
  assert.deepEqual(places(findingsBeforePush('HEAD', 'origin', work.root)).filter(([commit]) => commit === resolved), [[resolved, 'notes/merged.txt', 1, 1, 'drive path']]);
  const run = spawnSync(process.execPath, [SCRIPT, '--before-push'], { cwd: work.root, encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.ok(run.stdout.includes(`commit ${dirty.slice(0, 9)}, notes/mine.txt:2:3: This line names the home folder`), run.stdout);
  work.git('checkout', '--quiet', 'mine');
  const said = spawnSync(process.execPath, [SCRIPT, '--before-push'], { cwd: work.root, encoding: 'utf8' });
  assert.ok(said.stdout.includes(`commit ${told.slice(0, 9)}, its message:3:9: This line names a folder`), said.stdout);
  assert.match(said.stdout, /Nothing is public yet\./u);
  assert.doesNotMatch(`${run.stdout}${said.stdout}`, /alex|work\/|::error/u);
});
