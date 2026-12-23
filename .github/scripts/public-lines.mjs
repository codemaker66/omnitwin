import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// This repository is public. A line that names a folder on someone's own computer tells a
// reader nothing useful and says something about that person. This file answers one question
// for CI's change scope job: does a pull request add such a line?
//
// It looks only at what a change adds. A path that a removed or edited line of the same file
// already held may stay, and so may one that moves with its file. A line moved into another
// file counts as new there, and so does one more mention of a path.
//
// A line is public from the moment it is pushed, so CI's answer comes too late to keep it
// private. Ask first:
//
//   node .github/scripts/public-lines.mjs --before-push
//
// That asks the same of every commit that is on no branch of the remote yet, one by one, because
// a line that one commit adds and the next takes out is pushed with both. It reads the commits'
// messages too.
//
// What counts as naming a folder on one computer:
//
//   user folder   the home folder of a named person, on Windows, macOS or Linux, in Git
//                 Bash's form (a drive letter between slashes) or in the form where a tool
//                 writes the separators as hyphens.
//   drive path    a drive letter, a colon, a slash and a name; a folder of a mounted drive; or
//                 one of the few folders listed below in Git Bash's form.
//
// Placeholders and the system's own folders are neither. Write `C:/path/to/...` for an example.
// The check names the file and the line and never prints the path. It cannot see a path that is
// put together from parts, a folder named without its drive, a file's own name, a file that git
// takes for binary, or a person's name in prose.

// Names under a users folder that belong to no person: placeholders, and the accounts that
// hosted runners and container images make.
const NOBODY = /^(?:you|your[a-z-]*|user|username|name|me|u|x|someone|example|public|default|runner|runneradmin|worker|node|app|root|ubuntu|vscode|pwuser|postgres)$/iu;
// First folders that say nothing about one computer: words for a placeholder, and Windows's own.
const NOWHERE = /^(?:path|paths|absolute|folder|repo|project|example|somewhere|elsewhere|your[a-z-]*|windows|program|programdata)$/iu;
// A name that starts as a variable, an ellipsis or an angle bracket is filled in by the reader.
const FILLED_IN = /^(?:[<$%{~]|\.{2,}|\u2026)/u;

const SLASH = String.raw`(?:\\{1,4}|\/)`;
const NAME = String.raw`([^\\/\s"'\x60|*?,;:()[\]]+)`;
// Where a path may begin: after anything but a letter, a digit or a backslash, or after a line
// end, a return or a tab that the line writes as an escape.
const START = String.raw`(?:(?<![A-Za-z0-9\\])|(?<=\\[nrt]))`;
const isSomewhere = (name) => !/^users$/iu.test(name) && !NOWHERE.test(name) && !FILLED_IN.test(name);
const isSomebody = (name) => !NOBODY.test(name) && !FILLED_IN.test(name);
const KINDS = Object.freeze([
  // Windows takes a folder's name in any case, so behind a drive this one may be in either.
  // Without a drive a lower-case one is as likely a page of the app, so it must be as macOS has it.
  ['user folder', new RegExp(String.raw`${START}[A-Za-z]:${SLASH}[Uu][Ss][Ee][Rr][Ss]${SLASH}${NAME}`, 'gu'), isSomebody],
  ['user folder', new RegExp(String.raw`(?<![\w.~}-])\/(?:mnt\/)?[a-z]\/[Uu]sers\/${NAME}`, 'gu'), isSomebody],
  ['user folder', new RegExp(String.raw`(?<![\w.~}-]|(?<![A-Za-z0-9])[A-Za-z]:)\/Users\/${NAME}`, 'gu'), isSomebody],
  ['user folder', /(?<![\w.~}-])\/home\/([a-z][a-z0-9_-]*)(?=\/)/gu, isSomebody],
  ['user folder', /(?<![A-Za-z0-9])[A-Za-z]--Users-([A-Za-z0-9]+)/giu, isSomebody],
  // Not A or Q, in either case: with a line end behind them they open a question and its answer.
  ['drive path', new RegExp(String.raw`${START}[B-PR-Z]:${SLASH}(?!\/)${NAME}`, 'gu'), isSomewhere],
  // In lower case a letter and a colon are also a key and its value, so the name must be a word.
  ['drive path', new RegExp(String.raw`${START}[b-pr-z]:${SLASH}(?!\/)([A-Za-z][\w.-]{2,})`, 'gu'), isSomewhere],
  ['drive path', /(?<![\w.~}-])\/mnt\/[a-z]\/([A-Za-z][\w.-]*)/gu, isSomewhere],
  ['drive path', /(?<![\w.~}/-])\/[c-z]\/(claude|codex|tmp|downloads)(?=\/)/giu, () => true],
]);

// The rest of a path behind the name that was matched: two paths are one only when all of both is.
const REST = /^[^\s"'\x60|*?,;()[\]<>]*/u;

/** What one line names on someone's own computer: `{ kind, column, text }` for each, in the order they stand. */
export function privateFoldersIn(line) {
  return KINDS.flatMap(([kind, pattern, isOne]) => [...line.matchAll(pattern)].filter((match) => isOne(match[1])).map((match) => {
    const whole = match[0] + REST.exec(line.slice(match.index + match[0].length))[0];
    return { kind, column: match.index + 1, text: whole.replace(/\\+/gu, '/').replace(/[.:/]+$/u, '').toLowerCase() };
  })).sort((a, b) => a.column - b.column);
}

/**
 * The lines of one file's change that name a path its removed lines did not, as
 * `{ line, column, kind, mentions }`: the first place on the line, and how many there are.
 * `removed` and `added` are `{ number, text }` rows. A path counts as often as it stands there,
 * so a second mention of one that the file already held is a new one.
 */
export function newlyNamed(removed, added) {
  const held = new Map();
  for (const { text } of removed) for (const found of privateFoldersIn(text)) held.set(found.text, (held.get(found.text) ?? 0) + 1);
  const rows = [];
  for (const { number, text } of added) {
    const fresh = privateFoldersIn(text).filter((found) => {
      const left = held.get(found.text) ?? 0;
      if (left > 0) held.set(found.text, left - 1);
      return left === 0;
    });
    if (fresh.length > 0) rows.push({ line: number, column: fresh[0].column, kind: fresh[0].kind, mentions: fresh.length });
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

/** Every line that the change between two present commits adds and that names such a folder: `{ path, ...row }`, the row as newlyNamed gives it. */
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

/**
 * The same for every commit of `head` that is on no branch of `remote` yet, each against the
 * commit before it, and for its message: the same rows with their `commit`, and a null path for
 * a message. A merge answers only for lines that neither side had: the rest are their own commits'.
 */
export function findingsBeforePush(head = 'HEAD', remote = 'origin', cwd = process.cwd()) {
  if (git(['for-each-ref', '--count=1', `refs/remotes/${remote}/`], cwd) === '') throw new Error(`no branch of ${remote} is known here, so nothing can be told from what is public: fetch it first`);
  const commits = git(['rev-list', '--reverse', '--topo-order', head, '--not', `--remotes=${remote}`], cwd).split('\n').filter(Boolean);
  return commits.flatMap((commit) => {
    const [parents, ...message] = git(['show', '--no-patch', '--format=%P%n%B', commit], cwd).split('\n');
    const said = newlyNamed([], message.map((text, index) => ({ number: index + 1, text }))).map((row) => ({ commit, path: null, ...row }));
    const sides = parents.split(' ').filter(Boolean).map((parent) => findingsBetween(parent, commit, cwd));
    const added = (sides[0] ?? []).filter((row) => sides.every((side) => side.some((other) => other.path === row.path && other.line === row.line)));
    return [...said, ...added.map((row) => ({ commit, ...row }))];
  });
}

const SAYS = Object.freeze({
  'user folder': "This line names the home folder of a person's own computer",
  'drive path': "This line names a folder on one computer's drive",
});

// A workflow command ends a message at a line's end, and a property at a comma or a colon too.
const message = (value) => String(value).replace(/%/gu, '%25').replace(/\r/gu, '%0D').replace(/\n/gu, '%0A');
const property = (value) => message(value).replace(/:/gu, '%3A').replace(/,/gu, '%2C');

/**
 * What the command prints, never with a path it found. The runner writes a workflow command's
 * message alone to the log, and keeps the file and the line for the annotations of a step's
 * first ten errors, so the message begins with the place.
 */
export function report(findings, inCi) {
  const lines = new Set(findings.map(({ commit, path, line }) => JSON.stringify([commit, path, line]))).size;
  const rows = findings.map(({ commit, path, line, column, kind, mentions }) => {
    const place = path === null ? `commit ${commit.slice(0, 9)}, its message:${line}:${column}` : `${commit === undefined ? '' : `commit ${commit.slice(0, 9)}, `}${path}:${line}:${column}`;
    const text = `${place}: ${SAYS[kind]} (${mentions} ${mentions === 1 ? 'mention' : 'mentions'} on it).${inCi ? ' The line number is that of the merged file.' : ''}`
      + ' This repository is public: say what it is in neutral words, or write C:/path/to/... for an example. If it is no folder, put a space after the colon.';
    return inCi ? `::error file=${property(path)},line=${line},col=${column}::${message(text)}\n` : `${text.replace(/[\r\n]/gu, ' ')}\n`;
  });
  return rows.join('') + (lines === 0 ? "No added line names a folder on someone's own computer.\n" : `${lines} added line(s) name a folder on someone's own computer.\n`);
}

function main() {
  const argv = process.argv.slice(2);
  const beforePush = argv.length === 1 && argv[0] === '--before-push';
  if (!beforePush && !(argv.length === 4 && argv[0] === '--base' && argv[2] === '--head')) throw new Error('expected --before-push, or --base <commit> --head <commit>');
  const findings = beforePush ? findingsBeforePush() : findingsBetween(argv[1], argv[3]);
  process.stdout.write(report(findings, !beforePush));
  if (beforePush && findings.length > 0) process.stdout.write('Nothing is public yet. Reword each commit named here before you push: a line that a later commit takes out is pushed with both.\n');
  if (findings.length > 0) process.exitCode = 1;
}

// Compared by its real path: run through a linked folder, it would otherwise do nothing and succeed.
// Imported by something whose first argument is no file, it is not being run.
function isRun() {
  try { return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href; } catch { return false; }
}
if (process.argv[1] && isRun()) main();
