import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { runWithin } from './within.mjs';

// Runs commands side by side on one machine, for CI. Each command's output is printed whole when it ends, never mixed with
// another's. A failure never stops the rest; the exit code is 0 only when every command ended with 0. A command that hangs is
// stopped, which is a failure, and what it had said by then is printed.
//
//   node .github/scripts/side-by-side.mjs "<command>" "<command>"...
//
// A command is split at its spaces and started without a shell, so it holds no quotes and nothing for a shell to read.

/** Longer than any of them has taken, by three times. */
const MINUTES = 15;

/** Runs one task, `{ cwd, command: [name, ...arguments] }`; answers its exit code and all it printed. */
async function run({ cwd, command }, minutes) {
  const said = [];
  const code = await runWithin(minutes, command, { cwd }, (piece) => said.push(piece));
  return { code, said: Buffer.concat(said).toString('utf8') };
}

/** Runs every task, `atOnce` at a time; true when each one ended with 0. What a task that passed said is printed folded away. */
export async function runTasks(tasks, { atOnce, what, minutes = MINUTES, start = run }) {
  const waiting = [...tasks], failed = [];
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let task = waiting.shift(); task !== undefined; task = waiting.shift()) {
      const started = Date.now(), { code, said } = await start(task, minutes);
      console.log(`${code === 0 ? 'Passed' : 'FAILED'} after ${Math.round((Date.now() - started) / 1000)} s: ${task.name}`);
      if (code !== 0) { failed.push(task.name); console.log(said); } else if (said.trim() !== '') console.log(`::group::${task.name}\n${said}\n::endgroup::`);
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
  if (!await runTasks(tasks, { atOnce: tasks.length, what: 'Failed' })) process.exitCode = 1;
}
