import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runTasks } from './side-by-side.mjs';

// Lints the whole repository on every core of one machine, for CI. On your own computer use `pnpm lint`.
//
// ESLint works through its files on one core, and the web app has more of them than everything else together: `pnpm -r lint`
// spent six minutes on it with three cores idle. This cuts the web app's files into parts, puts every other
// package's own `lint` script beside them, and keeps as many running as the machine has cores.
//
// Nothing is left out: what to lint of the web app is read from its own `lint` script, every file of it that ESLint can lint
// is in exactly one part, and every package of the workspace with a `lint` script is run. The rules are the same ones.
//
//   node .github/scripts/lint-in-parts.mjs

const CUT = 'packages/web';
// How much of the web app's source, by size, each part gets. Every part reads the types its files need, so there are no more
// parts than cores to spare, and neighbours stay together: dealt out in turn, all three parts read nearly every type and took
// half as long again. The shares are uneven because the first files cost more: when one part in CI's log takes far longer than
// the others, move its share.
const SHARES = [0.26, 0.35, 0.39];
/** What eslint.config.js can lint: TypeScript, and the JavaScript that ESLint takes by itself. Its own ignores still count. */
const LINTED = /\.(?:[cm]?ts|tsx|[cm]?js)$/u;
/** Pages outside every package, which `pnpm -r` cannot see. */
const ON_THEIR_OWN = ['tools/set-down-listening/page.ts'];

const requireThat = (condition, message) => { if (!condition) throw new Error(message); };

/** What a package's `lint` script hands to ESLint: folders, and files of the package's own folder by their ending, as in
 *  `*.config.ts`. The script is ESLint and nothing else: a command before it or after it would run on your own computer and
 *  not here. */
export function namedIn(script) {
  const named = /^(?:node (?:--[\w=-]+ )*\S+\/)?eslint(?:\.js)?((?: (?:\w[\w-]*\/?|\*(?:\.\w+)+))+)$/u.exec(script ?? '')?.[1].trim().split(' ');
  requireThat(named !== undefined, `the lint script is not "eslint <folders and *.endings>": ${script}`);
  return named.map((name) => name.replace(/\/$/u, ''));
}

/** Cuts files, in order, into one run of neighbours for each share of their whole size, every file in exactly one. */
export function partsOf(files, shares) {
  const whole = files.reduce((sum, file) => sum + file.size, 0);
  const ends = shares.map((_, part) => shares.slice(0, part + 1).reduce((sum, share) => sum + share, 0) * whole);
  const parts = shares.map(() => []);
  let before = 0;
  for (const { path, size } of files) {
    // A file goes where its middle lies; the last part takes whatever rounding leaves over.
    const part = ends.findIndex((end) => before + size / 2 <= end);
    parts[part === -1 ? parts.length - 1 : part].push(path);
    before += size;
  }
  return parts.filter((part) => part.length > 0);
}

/** Every task of a full lint: `{ name, cwd, command }`, the longest first. */
export function lintTasks(root) {
  const packages = ['packages', 'tools'].flatMap((folder) => readdirSync(join(root, folder)).map((name) => `${folder}/${name}`))
    .filter((folder) => existsSync(join(root, folder, 'package.json')))
    .map((folder) => ({ folder, script: JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8')).scripts?.lint }))
    .filter(({ script }) => script !== undefined);
  const cut = packages.find(({ folder }) => folder === CUT);
  requireThat(cut !== undefined, `${CUT} has no lint script`);
  const filesOf = (name) => (name.startsWith('*') ? readdirSync(join(root, CUT)).filter((file) => file.endsWith(name.slice(1)))
    : readdirSync(join(root, CUT, name), { recursive: true, encoding: 'utf8' }).map((file) => `${name}/${file.replaceAll('\\', '/')}`));
  const files = namedIn(cut.script).flatMap(filesOf).filter((file) => LINTED.test(file)).sort().map((path) => ({ path, size: statSync(join(root, CUT, path)).size }));
  requireThat(files.length > 0, `${CUT} has no file to lint`);
  const eslint = join(root, CUT, 'node_modules/eslint/bin/eslint.js');
  const parts = partsOf(files, SHARES);
  return [
    ...parts.map((part, index) => ({ name: `${CUT}, part ${index + 1} of ${parts.length} (${part.length} files)`, cwd: join(root, CUT),
      // A file named on the command line that the rules leave out is a warning, where one found in a folder is passed over.
      command: [process.execPath, '--max-old-space-size=4096', eslint, '--no-warn-ignored', ...part] })),
    ...packages.filter(({ folder }) => folder !== CUT).map(({ folder }) => ({ name: folder, cwd: join(root, folder), command: ['pnpm', 'run', 'lint'] })),
    ...ON_THEIR_OWN.map((file) => ({ name: file, cwd: root, command: ['pnpm', 'exec', 'eslint', file] })),
  ];
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const tasks = lintTasks(resolve(import.meta.dirname, '../..'));
  if (!await runTasks(tasks, { atOnce: 4, what: 'Lint failed in' })) process.exitCode = 1;
}
