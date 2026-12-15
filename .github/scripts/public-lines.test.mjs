import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { findingsBetween, newlyNamed, privateFoldersIn } from './public-lines.mjs';
import { repository } from './scope-test-repository.mjs';

// Every sample that the rule refuses is put together from parts, so that this file passes the rule itself.
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'public-lines.mjs');
const D = 'D' + ':', C = 'C' + ':', HOME = 'User' + 's';
const kinds = (line) => privateFoldersIn(line).map(({ kind }) => kind);

test("a person's home folder is refused in every form the repository has held", () => {
  for (const line of [
    `saved to ${C}/${HOME}/alex/notes`, `"${C}\\\\${HOME}\\\\alex\\\\notes"`, `${C}\\${HOME}\\alex`, `file:///${C}/${HOME}/alex/app.mjs`,
    `/c/${HOME}/alex/work`, `/mnt/c/${HOME}/alex/work`, `/${HOME}/alex/Desktop`, `/${'home'}/alex/work`, `projects/C--${HOME}-alex-work/memory`,
    `packages/web/${C}/${HOME}/alex/report`,
  ]) assert.deepEqual(kinds(line), ['user folder'], line);
});

test("a folder on one computer's drive is refused, with either slash and in Git Bash's form", () => {
  for (const line of [
    `evidence in ${D}/claude/task-1/`, `OUT = "${D}\\\\claude\\\\out"`, `${'F'}:\\films of the hall\\one`, `(${D}/x.png)`,
    `bash /${'d'}/claude/queue/run.sh`, `\`${'E'}:/downloads/film.mp4\``,
  ]) assert.deepEqual(kinds(line), ['drive path'], line);
});

test('placeholders, the system\'s own folders, hosted runners and things that only look like paths pass', () => {
  for (const line of [
    'C:/path/to/capture', 'C:\\path\\to\\capture', 'C:\\\\repo\\\\packages\\\\web', 'X:/elsewhere/file', 'C:/<your folder>/x', 'C:/.../x', 'C:/…/x', 'D:/${name}/x',
    'C:/Windows/System32', 'C:\\Program Files\\Git\\bin', 'C:/Users/you/project', 'C:\\Users\\<you>\\project', '/Users/runner/work', '/home/runner/work', '/home/node/app',
    '/^Saved \\d\\d:\\d\\d$/u', 'https://example.com/d/claude', 'http://localhost:3000/c/tmp', 'at 12:30/1', 'GET /d/claude-notes', 'src/d/claude/x', 'a:/b', 'ratio W:H/2', 'C: is nearly full', 'D:',
    '/users/alex/profile', 'the Users table', '~/claude/x', '%USERPROFILE%\\x',
  ]) assert.deepEqual(kinds(line), [], line);
});

test('a line that already held a path may be edited; a path the file did not hold, or one more mention, is new', () => {
  const held = { number: 4, text: `| T-1 | see ${D}/claude/one/ | open |` };
  assert.deepEqual(newlyNamed([held], [{ number: 4, text: `| T-1 | see ${D}/claude/one/ | done |` }]), []);
  assert.deepEqual(newlyNamed([held], [{ number: 4, text: `| T-1 | see ${D}\\claude\\one | done |` }]), [], 'the same folder with the other slash');
  assert.deepEqual(newlyNamed([held], [{ number: 4, text: `| T-1 | see ${D}/claude/one/ and ${C}/${HOME}/alex/x | done |` }]), [{ line: 4, kind: 'user folder' }]);
  assert.deepEqual(newlyNamed([held], [{ number: 4, text: held.text }, { number: 5, text: held.text }]), [{ line: 5, kind: 'drive path' }]);
  assert.deepEqual(newlyNamed([], [{ number: 1, text: `${D}/claude/a ${D}/claude/b` }]), [{ line: 1, kind: 'drive path' }], 'one finding a line for each kind');
});

test('git comparison: the added lines of every kind of file are read, with their own line numbers, and nothing else is', (t) => {
  const repo = repository('public-lines-'); t.after(repo.cleanup);
  const old = `one\nsee ${D}/claude/old/\nthree\n`;
  const first = repo.commit({ 'notes/list.txt': old, 'notes/old.txt': `${old}${'the same words\n'.repeat(20)}`, 'src/app.ts': 'export const app = 1;\n' }, 'start');
  const clean = repo.commit({ 'src/app.ts': 'export const app = 2;\n', 'notes/list.txt': old.replace('three', 'four') }, 'clean');
  assert.deepEqual(findingsBetween(first, clean, repo.root), []);
  repo.git('mv', 'notes/old.txt', 'notes/a folder, moved.txt');
  const moved = repo.commit({}, 'moved');
  assert.deepEqual(findingsBetween(clean, moved, repo.root), [], 'a moved file names nothing new');
  const dirty = repo.commit({
    'notes/list.txt': `one\nsee ${D}/claude/old/\nfour\nfive\nnew: ${D}/claude/new/\n`,
    'notes/a folder, moved.txt': `${old}${'the same words\n'.repeat(20)}and ${C}/${HOME}/alex/x\n`,
    'src/-- a, b é.txt': `diff --git a/x b/x\n+++ ${D}/claude/in-a-line\n`,
  }, 'dirty');
  assert.deepEqual(findingsBetween(moved, dirty, repo.root).sort((a, b) => (a.path < b.path ? -1 : 1)), [
    { path: 'notes/a folder, moved.txt', line: 24, kind: 'user folder' },
    { path: 'notes/list.txt', line: 5, kind: 'drive path' },
    { path: 'src/-- a, b é.txt', line: 2, kind: 'drive path' },
  ]);
  repo.git('rm', '--quiet', 'notes/list.txt');
  assert.deepEqual(findingsBetween(dirty, repo.commit({}, 'removed'), repo.root), [], 'taking a path out is never refused');
});

test('the command fails on a finding, names the line, never prints the path, and fails when it cannot compare', (t) => {
  const repo = repository('public-lines-'); t.after(repo.cleanup);
  const first = repo.commit({ 'notes/a.txt': 'one\n' }, 'start');
  const clean = repo.commit({ 'notes/a.txt': 'one\ntwo\n' }, 'clean');
  const dirty = repo.commit({ 'notes/a, b.txt': `x ${C}/${HOME}/alex/diary\n` }, 'dirty');
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: repo.root, encoding: 'utf8' });
  const passed = run('--base', first, '--head', clean);
  assert.equal(passed.status, 0, passed.stderr);
  const refused = run('--base', clean, '--head', dirty);
  assert.equal(refused.status, 1);
  assert.match(refused.stdout, /^::error file=notes\/a%2C b\.txt,line=1::This line names the home folder/mu);
  assert.doesNotMatch(`${refused.stdout}${refused.stderr}`, /alex|diary/u);
  for (const args of [[], ['--base', '', '--head', dirty], ['--base', '0'.repeat(40), '--head', dirty], ['--base', 'e'.repeat(40), '--head', dirty], ['--base', clean, '--head', 'HEAD'], ['--head', dirty, '--base', clean]])
    assert.notEqual(run(...args).status, 0, JSON.stringify(args));
});
