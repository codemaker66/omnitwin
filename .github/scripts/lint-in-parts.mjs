import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Lints the whole repository on every core of one machine, for CI. On your own computer use `pnpm lint`.
//
// ESLint works through its files on one core, and the web app has more of them than everything else together: `pnpm -r lint`
// spent six minutes on it with three cores idle. This cuts the web app's files into parts of about equal size, puts every other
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

/** Cuts files, in order, into at most `count` parts of about equal size, each file in exactly one. `files` lists `{ path, size }`. */
export function partsOf(files, count) {
  const total = files.reduce((sum, { size }) => sum + size, 0), parts = Array.from({ length: count }, () => []);
  let before = 0;
  for (const { path, size } of files) {
    // The part its middle falls in, so that one large file does not push all that follows it along.
    parts[Math.min(count - 1, Math.floor(((before + size / 2) / Math.max(total, 1)) * count))].push(path);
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
  const files = foldersOf(cut.script).flatMap((folder) => readdirSync(join(root, CUT, folder), { recursive: true, encoding: 'utf8' }).map((file) => `${folder}/${file.replaceAll('\\', '/')}`))
    .filter((file) => LINTED.test(file)).sort().map((path) => ({ path, size: statSync(join(root, CUT, path)).size }));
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

/** Runs one task; answers its exit code and all it printed. */
function run({ cwd, command: [name, ...args] }) {
  return new Promise((done) => {
    const child = spawn(name, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    const said = [];
    child.stdout.on('data', (chunk) => said.push(chunk));
    child.stderr.on('data', (chunk) => said.push(chunk));
    child.on('error', (error) => { done({ code: 127, said: String(error) }); });
    child.on('close', (code) => { done({ code: code ?? 1, said: Buffer.concat(said).toString('utf8') }); });
  });
}

/** Runs every task, `atOnce` at a time; true when each one ended with 0. A failure never stops the rest. */
export async function runTasks(tasks, atOnce, start = run) {
  const waiting = [...tasks], failed = [];
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let task = waiting.shift(); task !== undefined; task = waiting.shift()) {
      const started = Date.now(), { code, said } = await start(task);
      console.log(`${code === 0 ? 'Passed' : 'FAILED'} after ${Math.round((Date.now() - started) / 1000)} s: ${task.name}`);
      if (code !== 0) { failed.push(task.name); console.log(said); }
    }
  }));
  if (failed.length > 0) console.log(`::error::Lint failed in: ${failed.join('; ')}`);
  return failed.length === 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const tasks = lintTasks(resolve(import.meta.dirname, '../..'));
  if (!await runTasks(tasks, 4)) process.exitCode = 1;
}
