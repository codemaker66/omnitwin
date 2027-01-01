import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runTasks } from './side-by-side.mjs';

// Lints the whole repository on every core of one machine, for CI. On your own computer use `pnpm lint`.
//
// ESLint works through its files on one core, and the web app has more of them than everything else together: `pnpm -r lint`
// spent six minutes on it with three cores idle. It also keeps in memory every type that its files need, and one process for
// all of the API's files came to the 4 GB that Node gives it. This cuts the files of those two into parts, runs three of the
// parts at a time, which is what the machine's memory holds, and every other package's own `lint` script beside them.
//
// Nothing is left out: what to lint of the two is read from their own `lint` scripts, every file of them that ESLint can lint
// is in exactly one part, and every package of the workspace with a `lint` script is run. The rules are the same ones.
//
//   node .github/scripts/lint-in-parts.mjs

// How much of a package's source, by size, each of its parts gets. Every part reads the types its files need, so there are no
// more parts than it takes, and neighbours stay together: dealt out in turn, all of the web app's parts read nearly every type
// and took half as long again. The web app's shares are uneven because its first files cost more: when one part in CI's log
// takes far longer than the others, move its share. A part that runs out of memory ("JavaScript heap out of memory", with no
// rule broken) needs a smaller share, or its package one part more: a larger heap for each would not fit the machine.
const CUT = { 'packages/web': [0.085, 0.085, 0.25, 0.28, 0.3], 'packages/api': [0.48, 0.52] };
/** The memory each part may use, in MB. */
const HEAP = 4096;
/** How many parts at a time. Four of them left 300 MB of the 16 GB that CI's machine has. The small packages take their turns beside them. */
const PARTS_AT_ONCE = 3;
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

/** The parts of one package's lint, by its own `lint` script. */
function tasksInParts(root, folder, script, shares) {
  const cwd = join(root, folder);
  const filesOf = (name) => (name.startsWith('*') ? readdirSync(cwd).filter((file) => file.endsWith(name.slice(1)))
    : readdirSync(join(cwd, name), { recursive: true, encoding: 'utf8' }).map((file) => `${name}/${file.replaceAll('\\', '/')}`));
  const files = namedIn(script).flatMap(filesOf).filter((file) => LINTED.test(file)).sort().map((path) => ({ path, size: statSync(join(cwd, path)).size }));
  requireThat(files.length > 0, `${folder} has no file to lint`);
  const parts = partsOf(files, shares);
  return parts.map((part, index) => ({ name: `${folder}, part ${index + 1} of ${parts.length} (${part.length} files)`, cwd,
    // A file named on the command line that the rules leave out is a warning, where one found in a folder is passed over.
    command: [process.execPath, `--max-old-space-size=${HEAP}`, join(cwd, 'node_modules/eslint/bin/eslint.js'), '--no-warn-ignored', ...part] }));
}

/** Every task of a full lint: `{ name, cwd, command }`, in the two queues that run beside each other. */
export function lintTasks(root) {
  const packages = ['packages', 'tools'].flatMap((folder) => readdirSync(join(root, folder)).map((name) => `${folder}/${name}`))
    .filter((folder) => existsSync(join(root, folder, 'package.json')))
    .map((folder) => ({ folder, script: JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8')).scripts?.lint }))
    .filter(({ script }) => script !== undefined);
  for (const folder of Object.keys(CUT)) requireThat(packages.some((one) => one.folder === folder), `${folder} has no lint script`);
  return {
    parts: Object.entries(CUT).flatMap(([folder, shares]) => tasksInParts(root, folder, packages.find((one) => one.folder === folder).script, shares)),
    small: [
      ...packages.filter(({ folder }) => !(folder in CUT)).map(({ folder }) => ({ name: folder, cwd: join(root, folder), command: ['pnpm', 'run', 'lint'] })),
      ...ON_THEIR_OWN.map((file) => ({ name: file, cwd: root, command: ['pnpm', 'exec', 'eslint', file] })),
    ],
  };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const { parts, small } = lintTasks(resolve(import.meta.dirname, '../..')), what = 'Lint failed in';
  const passed = await Promise.all([runTasks(parts, { atOnce: PARTS_AT_ONCE, what }), runTasks(small, { atOnce: 1, what })]);
  if (passed.includes(false)) process.exitCode = 1;
}
