import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Runs commands side by side on one machine, for CI. Each command's output is printed whole when it ends, never mixed with
// another's. A failure never stops the rest; the exit code is 0 only when every command ended with 0.
//
//   node .github/scripts/side-by-side.mjs "<command>" "<command>"...
//
// A command is split at its spaces and started without a shell, so it holds no quotes and nothing for a shell to read.

/** Runs one task, `{ cwd, command: [name, ...arguments] }`; answers its exit code and all it printed. */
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

/** Runs every task, `atOnce` at a time; true when each one ended with 0. `aloud` prints what a task that passed said, too. */
export async function runTasks(tasks, { atOnce, what, aloud = false, start = run }) {
  const waiting = [...tasks], failed = [];
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let task = waiting.shift(); task !== undefined; task = waiting.shift()) {
      const started = Date.now(), { code, said } = await start(task);
      console.log(`${code === 0 ? 'Passed' : 'FAILED'} after ${Math.round((Date.now() - started) / 1000)} s: ${task.name}`);
      if (code !== 0) { failed.push(task.name); console.log(said); } else if (aloud) console.log(`::group::${task.name}\n${said}\n::endgroup::`);
    }
  }));
  if (failed.length > 0) console.log(`::error::${what}: ${failed.join('; ')}`);
  return failed.length === 0;
}

/** The commands given, each a task of its own. */
export function tasksOf(commands) {
  if (commands.length === 0) throw new Error('no command to run');
  return commands.map((command) => {
    if (!/^[\w@./=:!-]+(?: [\w@./=:!-]+)*$/u.test(command)) throw new Error(`not a plain command: ${command}`);
    return { name: command, cwd: process.cwd(), command: command.split(' ') };
  });
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const tasks = tasksOf(process.argv.slice(2));
  if (!await runTasks(tasks, { atOnce: tasks.length, what: 'Failed', aloud: true })) process.exitCode = 1;
}
