import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// This repository is public. A line that names a folder on someone's own computer tells a
// reader nothing they can use, and tells everyone the person's user name and how their disks
// are laid out. This file answers one question for CI's change scope job: does a pull request
// add such a line?
//
// It looks only at what a change adds. The lines that were there before it are being reworded
// in changes of their own (T-762), so a line that already held a path may be edited without
// rewording it, and a file may be moved; what is refused is a path that its file did not hold.
//
// What counts as naming a folder on one computer:
//
//   user folder   the home folder of a named person, on Windows, macOS or Linux, in Git
//                 Bash's form (a drive letter between slashes) or in the form where a tool
//                 writes the separators as hyphens.
//   drive path    an upper-case drive letter, a colon, a slash and a folder.
//
// Placeholders and the system's own folders are neither. Write `C:/path/to/...` for an example.
// The check names the file and the line and never prints the path. It cannot see a path that is
// put together from parts, a folder named without its drive, or a person's name in prose.
export const PUBLIC_LINES_POLICY = 'venviewer-public-lines-v1';

// Names under a users folder that belong to no person: placeholders, and the accounts that
// hosted runners and container images make.
const NOBODY = /^(?:you|your[a-z-]*|user|username|name|me|u|x|someone|example|public|default|runner|runneradmin|node|app|root|ubuntu|vscode|pwuser|postgres)$/iu;
// First folders that say nothing about one computer: words for a placeholder, and Windows's own.
const NOWHERE = /^(?:path|paths|absolute|folder|repo|project|example|somewhere|elsewhere|checked|private|captures?|assets|data|other|secrets?|foundry|your[a-z-]*|windows|program|programdata)$/iu;
// A name that starts as a variable, an ellipsis or an angle bracket is filled in by the reader.
const FILLED_IN = /^(?:[<$%{~]|\.{2,}|\u2026)/u;

const SLASH = String.raw`(?:\\{1,4}|\/)`;
const NAME = String.raw`([^\\/\s"'\x60|*?,;:()[\]]+)`;
const KINDS = Object.freeze([
  ['user folder', new RegExp(String.raw`(?:(?<![A-Za-z0-9])[A-Za-z]:${SLASH}|(?<![\w.~}-])\/(?:mnt\/)?(?:[a-z]\/)?)Users${SLASH}${NAME}`, 'gu'), (name) => !NOBODY.test(name) && !FILLED_IN.test(name)],
  ['user folder', /(?<![\w.~}-])\/home\/([a-z][a-z0-9_-]*)(?=\/)/gu, (name) => !NOBODY.test(name)],
  ['user folder', /(?<![A-Za-z0-9])[A-Za-z]--Users-([A-Za-z0-9]+)/gu, (name) => !NOBODY.test(name)],
  ['drive path', new RegExp(String.raw`(?<![A-Za-z0-9\\])[A-Z]:${SLASH}(?!\/)${NAME}`, 'gu'), (name) => !/^users$/iu.test(name) && !NOWHERE.test(name) && !FILLED_IN.test(name)],
  ['drive path', /(?<![\w.~}/-])\/[c-z]\/(claude|codex|tmp|downloads)(?=\/)/giu, () => true],
]);

/** What one line names on someone's own computer: `{ kind, text }` for each. */
export function privateFoldersIn(line) {
  return KINDS.flatMap(([kind, pattern, isOne]) =>
    [...line.matchAll(pattern)].filter((match) => isOne(match[1])).map((match) => ({ kind, text: match[0].replace(/\\+/gu, '/').toLowerCase() })));
}

/**
 * The lines of one file's change that name a folder its removed lines did not. `removed` and
 * `added` are `{ number, text }` rows. A name counts as often as it stands there, so a second
 * mention of a folder the file already named is a new one.
 */
export function newlyNamed(removed, added) {
  const held = new Map();
  for (const { text } of removed) for (const found of privateFoldersIn(text)) held.set(found.text, (held.get(found.text) ?? 0) + 1);
  const rows = [];
  for (const { number, text } of added) {
    const kinds = new Set();
    for (const found of privateFoldersIn(text)) {
      const left = held.get(found.text) ?? 0;
      if (left > 0) held.set(found.text, left - 1);
      else kinds.add(found.kind);
    }
    for (const kind of kinds) rows.push({ line: number, kind });
  }
  return rows;
}

const COMMIT = /^[0-9a-f]{40}$/u;
const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/u;

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

function requireCommit(name, sha, cwd) {
  if (typeof sha !== 'string' || !COMMIT.test(sha) || /^0+$/u.test(sha)) throw new Error(`${name} is not a full commit id`);
  git(['cat-file', '-e', `${sha}^{commit}`], cwd);
}

/** The removed and added rows of one file's unified diff with no context. */
function rowsOf(diff) {
  const removed = [], added = [];
  let before = 0, after = 0, inHunk = false;
  for (const line of diff.split('\n')) {
    const hunk = HUNK.exec(line);
    if (hunk !== null) { before = Number(hunk[1]); after = Number(hunk[2]); inHunk = true; }
    else if (inHunk && line.startsWith('-')) removed.push({ number: before++, text: line.slice(1) });
    else if (inHunk && line.startsWith('+')) added.push({ number: after++, text: line.slice(1) });
  }
  return { removed, added };
}

const DIFF = ['-c', 'core.quotePath=false', 'diff', '--unified=0', '--no-color', '--no-ext-diff', '--no-textconv', '--find-renames', '--diff-filter=AMR'];

/** Every line that the change between two present commits adds and that names such a folder: `{ path, line, kind }`. */
export function findingsBetween(base, head, cwd = process.cwd()) {
  requireCommit('base', base, cwd);
  requireCommit('head', head, cwd);
  // A moved file is compared with the file it was: its status is followed by two paths.
  const fields = git(['diff', '--name-status', '--find-renames', '--diff-filter=AMR', '-z', base, head], cwd).split('\u0000');
  const files = [];
  for (let index = 0; index + 1 < fields.length;) {
    const paths = fields[index].startsWith('R') ? [fields[index + 1], fields[index + 2]] : [fields[index + 1]];
    index += 1 + paths.length;
    files.push(paths);
  }
  // Git writes the patches in the order of that list, each behind a line that no line of a
  // hunk can be. Should the two ever disagree, each file is asked for by its own name.
  const whole = git([...DIFF, base, head], cwd).split(/^diff --git /mu).slice(1);
  const patchOf = whole.length === files.length ? (_paths, at) => whole[at]
    : (paths) => git([...DIFF, base, head, '--', ...paths.map((path) => `:(top,literal)${path}`)], cwd);
  return files.flatMap((paths, at) => {
    const { removed, added } = rowsOf(patchOf(paths, at));
    return newlyNamed(removed, added).map((row) => ({ path: paths.at(-1), ...row }));
  });
}

// A workflow command ends a property at a comma or a colon and a message at a line's end.
const property = (value) => String(value).replace(/%/gu, '%25').replace(/\r/gu, '%0D').replace(/\n/gu, '%0A').replace(/:/gu, '%3A').replace(/,/gu, '%2C');

const SAYS = Object.freeze({
  'user folder': "This line names the home folder of a person's own computer.",
  'drive path': "This line names a folder on one computer's drive.",
});

function main() {
  const argv = process.argv.slice(2);
  if (argv.length !== 4 || argv[0] !== '--base' || argv[2] !== '--head') throw new Error('expected --base <commit> --head <commit>');
  const findings = findingsBetween(argv[1], argv[3]);
  for (const { path, line, kind } of findings)
    process.stdout.write(`::error file=${property(path)},line=${line}::${SAYS[kind]} This repository is public: say what it is in neutral words, or write C:/path/to/... for an example.\n`);
  process.stdout.write(findings.length === 0 ? "No added line names a folder on someone's own computer.\n" : `${findings.length} added line(s) name a folder on someone's own computer.\n`);
  if (findings.length > 0) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
