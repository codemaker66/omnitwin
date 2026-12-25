import { spawn } from 'node:child_process';
import { readFileSync, realpathSync, rmSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Runs one command with a time limit, for CI. Output that is printed whole at the end is lost with a command that hangs: the
// job's own limit ends the script that holds it, and the job is red with nothing to read. So the command is ended first, with
// everything it started, and what it had said by then is kept.
//
//   node .github/scripts/within.mjs <minutes> <file with the environment as JSON, read and removed> <command...>
//
// (.github/scripts/lanes.mjs starts it like that, inside a lane.)

/** The exit code of a command that was stopped, as timeout(1) gives it. */
export const STOPPED = 124;
const LAST_WORDS_MS = 5_000;

/**
 * Runs `[name, ...arguments]` for at most so many minutes. `hear`, when given, gets every piece of its output; without it the
 * command writes to this process's own. Answers its exit code: 127 when it could not start, 124 when it was stopped, and 1
 * when a signal ended it.
 */
export function runWithin(minutes, [name, ...args], options = {}, hear = null) {
  return new Promise((done) => {
    // In a process group of its own, so that stopping it stops what it started too: a test runner's workers, pnpm's children.
    const group = process.platform !== 'win32';
    const child = spawn(name, args, { ...options, detached: group, stdio: ['ignore', ...(hear === null ? ['inherit', 'inherit'] : ['pipe', 'pipe'])] });
    const say = (words) => { if (hear === null) console.error(words); else hear(Buffer.from(`${words}\n`)); };
    let stopped = false, letGo;
    const end = (code) => { clearTimeout(limit); clearTimeout(letGo); done(code); };
    const limit = setTimeout(() => {
      stopped = true;
      say(`\nStopped: it had not ended after ${minutes} minutes.`);
      try { if (group) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch { /* It ended by itself just now. */ }
      // Something it started may have left the group and still hold the output open: it is not waited for.
      letGo = setTimeout(() => { child.stdout?.destroy(); child.stderr?.destroy(); end(STOPPED); }, LAST_WORDS_MS);
    }, minutes * 60_000);
    child.stdout?.on('data', hear);
    child.stderr?.on('data', hear);
    child.on('error', (error) => { say(String(error)); end(127); });
    child.on('close', (code) => { end(stopped ? STOPPED : code ?? 1); });
  });
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [minutes, environment, ...command] = process.argv.slice(2);
  const env = JSON.parse(readFileSync(environment, 'utf8'));
  rmSync(environment);
  process.exitCode = await runWithin(Number(minutes), command, { env });
}
