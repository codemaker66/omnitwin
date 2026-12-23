import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Holds this folder to the build of Studio it was copied from. Every file of Studio's here is
// listed in manifest.json with its length and SHA-256, and the folder may hold nothing else but
// the few files named in OWN. The manifest also lists what was left out, with the reason, and
// the pictures, figures, films and fonts of the build that are kept elsewhere, so that wherever
// they are put can be compared with it later.
//
//   node packages/studio/check/check.mjs
//
// The manifest is tied to the build as well: the build's id is one hash over the path and the
// hash of each of its code files, and the rows here have to give that id again. So a changed
// code file cannot be let in by writing its new hash into the manifest alone: the build would
// then be another one, and has to be named as such. The id does not cover the data files under
// assets/ or the files under stills/: those are held by their own rows.

// What this folder holds that did not come with the build.
export const OWN = Object.freeze(['README.md', 'THIRD-PARTY-NOTICES.md', 'check/check.mjs', 'check/manifest.json']);

const HERE = dirname(fileURLToPath(import.meta.url));
export const FOLDER = join(HERE, '..');
export const readManifest = () => JSON.parse(readFileSync(join(HERE, 'manifest.json'), 'utf8'));

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const filesOf = (groups) => groups.flatMap((group) => group.files);

/** Every file under `folder`, by its path with forward slashes. A link is listed, never followed. */
function walk(folder, under = '') {
  return readdirSync(join(folder, under), { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? walk(folder, `${under}${entry.name}/`) : [`${under}${entry.name}`]));
}

// The build counts as code: scripts, styles, pages and data outside the folders of assets, stills and survey pictures.
const isCode = ({ path }) => /\.(?:js|mjs|css|html|json)$/u.test(path) && !/^(?:assets|stills|survey)\//u.test(path);

/** The build's id, from the rows of its code files: those here and those of them that were left out. */
export function buildId(manifest) {
  const served = [...manifest.files, ...filesOf(manifest.leftOut.filter((group) => group.served))];
  const rows = served.filter(isCode).sort((a, b) => (a.path < b.path ? -1 : 1));
  return sha256(rows.map(({ path, sha256: hash }) => `${path}\0${hash}\n`).join(''));
}

/** What is wrong with `folder` by `manifest`, as plain lines. An empty list means every file is as it was in the build. */
export function problemsIn(folder, manifest) {
  const problems = [];
  const listed = [...manifest.files, ...filesOf(manifest.leftOut), ...filesOf(manifest.elsewhere)].map(({ path }) => path);
  for (const path of new Set(listed.filter((path, index) => listed.indexOf(path) !== index))) problems.push(`listed twice in the manifest: ${path}`);
  if (buildId(manifest) !== manifest.build) problems.push(`the manifest's rows for code files are not those of build ${manifest.build.slice(0, 8)}`);

  const here = new Set(walk(folder));
  for (const { path, bytes, sha256: hash } of manifest.files) {
    if (!here.delete(path)) { problems.push(`missing: ${path}`); continue; }
    // A link is refused, never read through: the build's bytes have to be in the folder itself.
    if (!lstatSync(join(folder, path)).isFile()) { problems.push(`not a plain file: ${path}`); continue; }
    const data = readFileSync(join(folder, path));
    if (data.length !== bytes) problems.push(`changed: ${path} (${data.length} bytes, not ${bytes})`);
    else if (sha256(data) !== hash) problems.push(`changed: ${path} (the same length, other bytes)`);
  }
  for (const path of OWN) {
    if (!here.delete(path)) problems.push(`missing: ${path}`);
    else if (!lstatSync(join(folder, path)).isFile()) problems.push(`not a plain file: ${path}`);
  }
  for (const path of here) problems.push(`not in the manifest: ${path}`);
  return problems;
}

const said = (files) => `${files.length} ${files.length === 1 ? 'file' : 'files'}, ${files.reduce((sum, { bytes }) => sum + bytes, 0).toLocaleString('en-GB')} bytes`;

export function report(manifest, problems) {
  const lines = problems.length > 0
    ? [`Studio's code is not as it was in build ${manifest.build.slice(0, 8)}:`, ...problems.map((problem) => `  ${problem}`),
      'It is changed only with its builder\'s agreement: see packages/studio/README.md.']
    : [`Studio's code is as it was in build ${manifest.build.slice(0, 8)}: ${said(manifest.files)}.`];
  return [...lines, 'Left out:', ...manifest.leftOut.flatMap(({ what, why, files }) => [`  ${what} (${said(files)}). ${why}`]),
    'Kept elsewhere, not in this folder:', ...manifest.elsewhere.map(({ what, files }) => `  ${what} (${said(files)}).`)].join('\n');
}

function main() {
  const manifest = readManifest();
  const problems = problemsIn(FOLDER, manifest);
  process.stdout.write(`${report(manifest, problems)}\n`);
  if (problems.length > 0) process.exitCode = 1;
}

// Compared by its real path: run through a linked folder, it would otherwise do nothing and succeed.
function isRun() {
  try { return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href; } catch { return false; }
}
if (process.argv[1] && isRun()) main();
