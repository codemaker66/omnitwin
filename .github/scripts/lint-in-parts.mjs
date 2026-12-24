import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runTasks } from './side-by-side.mjs';

// Lints the whole repository on every core of one machine, for CI. On your own computer use `pnpm lint`.
//
// ESLint works through its files on one core, and the web app has more of them than everything else together: `pnpm -r lint`
// spent six minutes on it with three cores idle. This deals the web app's files out into parts, puts every other
// package's own `lint` script beside them, and keeps as many running as the machine has cores.
//
// Nothing is left out: the web app's folders are read from its own `lint` script, every file in them that ESLint can lint
// is in exactly one part, and every package of the workspace with a `lint` script is run. The rules are the same ones.
//
//   node .github/scripts/lint-in-parts.mjs

const CUT = 'packages/web';
// Every part reads the types of the whole app first, so more parts than cores to spare cost more than they save.
const PARTS = 3;
/** What eslint.config.js can lint: TypeScript, and the JavaScript that ESLint takes by itself. Its own ignores still count. */
const LINTED = /\.(?:[cm]?ts|tsx|[cm]?js)$/u;
/** Pages outside every package, which `pnpm -r` cannot see. */
const ON_THEIR_OWN = ['tools/set-down-listening/page.ts'];

const requireThat = (condition, message) => { if (!condition) throw new Error(message); };

/** The folders a package's `lint` script hands to ESLint. */
export function foldersOf(script) {
  const folders = /\beslint(?:\.js)?((?: \w[\w-]*\/?)+)$/u.exec(script ?? '')?.[1].trim().split(' ');
  requireThat(folders !== undefined, `the lint script is not "eslint <folders>": ${script}`);
  return folders.map((folder) => folder.replace(/\/$/u, ''));
}

/** Deals files out in turn into at most `count` parts, each file in exactly one. In turn, because neighbours cost alike. */
export function partsOf(files, count) {
  return Array.from({ length: Math.min(count, files.length) }, (_, part) => files.filter((_file, index) => index % count === part));
}

/** Every task of a full lint: `{ name, cwd, command }`, the longest first. */
export function lintTasks(root) {
  const packages = ['packages', 'tools'].flatMap((folder) => readdirSync(join(root, folder)).map((name) => `${folder}/${name}`))
    .filter((folder) => existsSync(join(root, folder, 'package.json')))
    .map((folder) => ({ folder, script: JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8')).scripts?.lint }))
    .filter(({ script }) => script !== undefined);
  const cut = packages.find(({ folder }) => folder === CUT);
  requireThat(cut !== undefined, `${CUT} has no lint script`);
  const files = foldersOf(cut.script).flatMap((folder) => readdirSync(join(root, CUT, folder), { recursive: true, encoding: 'utf8' }).map((file) => `${folder}/${file.replaceAll('\\', '/')}`))
    .filter((file) => LINTED.test(file)).sort();
  requireThat(files.length > 0, `${CUT} has no file to lint`);
  const eslint = join(root, CUT, 'node_modules/eslint/bin/eslint.js');
  const parts = partsOf(files, PARTS);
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
