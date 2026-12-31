import { execFile, spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

// Runs several shards of a PostgreSQL suite side by side on one machine, with no suite changed.
//
// The API's PostgreSQL suites run one file after another, because every file accepts one address alone (a loopback
// host, a port and a database's name) and refuses any other: that is what keeps them off a real database. So a machine
// with four cores used one of them, and each shard had a machine of its own that spent a minute being set up.
//
// A lane is a network of its own on the machine. Its loopback holds a PostgreSQL that no other lane can see, at exactly
// the address the suites accept, and the command runs inside that network (nsenter) with the machine's files and as the
// same user. A suite cannot tell a lane from a machine to itself: its own server, so its own roles too, which a
// migration makes for the whole server. A lane reaches nothing else, not another lane and not the internet (--network none).
//
//   node .github/scripts/lanes.mjs --lanes 4 --job 1/3 --image <postgres image> --databases-from VENVIEWER_ --port 55476 \
//     --minutes 15 --logs <folder> [--merge-reports <file with {lane} in it>] [--beside "<command>"]... -- <command, with {shard} and {lane} in it>
//
// Job 1 of 3 with four lanes runs shards 1, 4, 7 and 10 of 12: {shard} becomes 1/12 in the first, {lane} 1. A command given with --beside has one
// more lane, for itself. Each lane has every database that an address in the environment names, made before anything
// starts. Every lane runs to its end; the exit code is 0 only when every one of them ended with 0. Each lane's output is
// printed whole, one lane after another, under a heading of its own. So a lane that hangs is stopped after --minutes, sooner
// than the job itself would be, and its output so far is printed like the others'.
//
// PostgreSQL here keeps its files in memory and does not wait for a disk: the data live as long as the job does. What a
// suite can see of a commit, a lock or a rollback is the same.

const requireThat = (condition, message) => { if (!condition) throw new Error(message); };
const wholeNumber = (text, name) => { requireThat(/^[1-9]\d?$/u.test(text ?? ''), `${name} must be a whole number, one or more`); return Number(text); };

/** The shard each lane of a job runs, as Vitest's --shard counts them. The jobs take them in turn, so that neighbours, which
 *  are dealt the slowest files, do not share a machine. */
export function shardsOfJob(job, lanes) {
  const [, index, count] = /^([1-9]\d?)\/([1-9]\d?)$/u.exec(job ?? '') ?? [];
  requireThat(index !== undefined && Number(index) <= Number(count), '--job must be a place among the jobs, such as 1/3');
  return Array.from({ length: lanes }, (_, lane) => `${lane * Number(count) + Number(index)}/${Number(count) * lanes}`);
}

/**
 * The databases that the environment's addresses name. Every address must be one of this job's own: PostgreSQL on this
 * machine's loopback at the lanes' port, as the user the lanes' servers are made with, and a name that says it is for tests.
 */
export function databasesNamed(environment, prefix, port) {
  requireThat(/^[A-Z][A-Z_]*_$/u.test(prefix ?? ''), '--databases-from must be the start of the variables\' names');
  const names = new Set();
  for (const [variable, address] of Object.entries(environment)) {
    if (!variable.startsWith(prefix) || !variable.endsWith('_DATABASE_URL')) continue;
    const name = new RegExp(`^postgresql://postgres:postgres@127\\.0\\.0\\.1:${port}/([a-z][a-z0-9_]*_(?:test|ci))$`, 'u').exec(address ?? '')?.[1];
    // The address itself is not repeated: whatever is there instead may be a real one.
    requireThat(name !== undefined, `${variable} is not a disposable database at the lanes' own address`);
    names.add(name);
  }
  requireThat(names.size > 0, `no variable that starts with ${prefix} names a database`);
  return [...names].sort();
}

/** One Vitest JSON report out of several: every file's results, and the counts added up. No file may be in two of them. */
export function mergedReport(reports) {
  requireThat(reports.length > 0, 'no report to merge');
  const files = new Set(), merged = { success: true, testResults: [] };
  for (const [index, report] of reports.entries()) {
    requireThat(Array.isArray(report?.testResults) && typeof report.success === 'boolean', `report ${index + 1} is not a Vitest JSON report`);
    merged.success &&= report.success;
    for (const [key, value] of Object.entries(report)) if (/^num[A-Z]/u.test(key)) merged[key] = (merged[key] ?? 0) + value;
    for (const result of report.testResults) {
      requireThat(!files.has(result.name), `two lanes ran ${result.name}`);
      files.add(result.name);
      merged.testResults.push(result);
    }
  }
  return merged;
}

/** The command line as this file takes it. */
export function readArguments(argv) {
  const end = argv.indexOf('--');
  requireThat(end !== -1 && end < argv.length - 1, 'a command is needed after --');
  const options = new Map(), beside = [];
  for (let index = 0; index < end; index += 2) {
    const [name, value] = [argv[index], argv[index + 1]];
    if (name === '--beside' && index + 1 < end) { beside.push(value.split(' ')); continue; }
    requireThat(['--lanes', '--job', '--image', '--databases-from', '--port', '--minutes', '--logs', '--merge-reports'].includes(name), `unknown option ${name}`);
    requireThat(index + 1 < end && !options.has(name), `${name} needs one value`);
    options.set(name, value);
  }
  const image = options.get('--image');
  requireThat(/^[a-z0-9./_-]+:[\w.-]+@sha256:[0-9a-f]{64}$/u.test(image ?? ''), '--image must name an image by its digest');
  requireThat(options.has('--logs'), '--logs is needed');
  requireThat(/^[1-9]\d{3,4}$/u.test(options.get('--port') ?? ''), '--port must be a port');
  const mergeInto = options.get('--merge-reports') ?? null;
  requireThat(mergeInto === null || mergeInto.includes('-{lane}'), '--merge-reports needs -{lane} in the file name');
  return { lanes: wholeNumber(options.get('--lanes'), '--lanes'), job: options.get('--job'), image, port: Number(options.get('--port')),
    minutes: wholeNumber(options.get('--minutes'), '--minutes'),
    prefix: options.get('--databases-from'), logs: resolve(options.get('--logs')), mergeInto, beside, command: argv.slice(end + 1) };
}

const run = promisify(execFile);
const WITHIN = join(import.meta.dirname, 'within.mjs');
/** What Docker answered. A container's log has two streams: how the image set itself up is on the first, and what PostgreSQL then
 *  says for itself is on the second. */
export const answerOf = (asked, { stdout, stderr }) => (asked === 'logs' ? stdout + stderr : stdout).trim();
const askDocker = async (...args) => answerOf(args[0], await run('docker', args, { timeout: 120_000 }));
const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });

/** Fetches the image; tries three times, as the runner itself does for a job's services. */
async function pull(docker, image, wait) {
  for (let attempt = 1; ; attempt += 1) {
    try { await docker('pull', '--quiet', image); return; } catch (error) {
      if (attempt === 3) throw error;
      console.log(`The image did not come (${error.message.split('\n')[0]}). Trying again.`);
      await wait(attempt * 5_000);
    }
  }
}

/**
 * Starts a lane's PostgreSQL with its databases; answers the process whose network the lane is.
 *
 * --init puts a small first process in front of PostgreSQL. Without it PostgreSQL is the container's first process and is
 * handed every process whose parent has gone, such as a health probe that outlived its time limit. When one of those ends
 * with a code other than 0 or 1, PostgreSQL takes it for a crash of its own, ends every session and recovers, in the middle
 * of the tests (T-989).
 *
 * ip_local_reserved_ports keeps the port for PostgreSQL. It is one of those that the kernel hands to whoever connects, and it is
 * asked for from the first moment, when nothing listens there yet. Now and then an asker was handed the very port it was asking
 * for, and so was connected to itself. The port then stays taken for a minute, and PostgreSQL starts without it: it runs, and
 * nobody can reach it at this address (T-1104).
 */
async function openLane(docker, name, { image, port }, databases, wait) {
  await docker('run', '--detach', '--name', name, '--network', 'none', '--sysctl', `net.ipv4.ip_local_reserved_ports=${port}`, '--init', '--shm-size=256m', '--tmpfs', '/var/lib/postgresql/data:rw,size=3g',
    '--env', 'POSTGRES_USER=postgres', '--env', 'POSTGRES_PASSWORD=postgres',
    // On its own loopback the image would let anybody in; a job's service asks for the password, so a lane does too.
    '--env', 'POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256', image,
    '-c', `port=${port}`, '-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off', '-c', 'max_wal_size=128MB', '-c', 'min_wal_size=32MB');
  // Asked over TCP: the image starts a first server on its socket alone, to set itself up, and stops it again.
  const deadline = Date.now() + 90_000;
  for (;;) {
    try { await docker('exec', name, 'pg_isready', '--host=127.0.0.1', `--port=${port}`, '--username=postgres'); break; } catch (error) {
      if (Date.now() > deadline) {
        throw new Error(`${name}: PostgreSQL did not answer. ${await docker('inspect', '--format', '{{json .State}}', name)}\n${await docker('logs', '--tail', '30', name)}`, { cause: error });
      }
      await wait(250);
    }
  }
  const statements = databases.flatMap((database) => ['--command', `CREATE DATABASE ${database}`]);
  await docker('exec', name, 'psql', `--port=${port}`, '--username=postgres', '--no-password', '--no-psqlrc', '--quiet', '--set=ON_ERROR_STOP=1', ...statements);
  return docker('inspect', '--format', '{{.State.Pid}}', name);
}

/** What puts a command into the network of the process `pid`. That needs root, and setpriv puts this user back. */
const enterNetwork = (pid) => ['sudo', '-n', 'nsenter', '--target', pid, '--net', '--', 'setpriv', `--reuid=${process.getuid()}`, `--regid=${process.getgid()}`, '--init-groups'];

/** Runs the command inside a lane's network, as this user and with this environment; answers its exit code. */
export function runInLane(pid, command, { log, minutes, enter = enterNetwork }) {
  // Root's sudo would drop the environment, so it goes through a file. The time limit is kept inside, where this user may stop
  // what is running: from out here it belongs to root.
  const environment = join(log, '..', `environment-${pid}.json`);
  writeFileSync(environment, JSON.stringify(process.env), { mode: 0o600 });
  const [name, ...args] = [...enter(pid), process.execPath, WITHIN, String(minutes), environment, ...command];
  return new Promise((done) => {
    const output = createWriteStream(log);
    const child = spawn(name, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.pipe(output, { end: false });
    child.stderr.pipe(output, { end: false });
    child.on('error', (error) => { output.end(`${String(error)}\n`, () => { done(127); }); });
    child.on('close', (code) => { output.end(() => { done(code ?? 1); }); });
  });
}

/** What each lane runs: its name for the log and its command. */
export function lanesOf({ job, lanes, command, beside }) {
  return [
    ...shardsOfJob(job, lanes).map((shard, index) => ({ says: `Shard ${shard}`,
      command: command.map((part) => part.replaceAll('{shard}', shard).replaceAll('{lane}', String(index + 1))) })),
    ...beside.map((other) => ({ says: other.join(' '), command: other })),
  ].map((lane, index) => ({ ...lane, name: `lane-${index + 1}` }));
}

/** Runs them all; answers 0 only when every lane ended with 0. The last argument is for this file's test, which has no Docker. */
export async function runLanes(options, environment = process.env, { docker = askDocker, inLane = runInLane, wait = pause } = {}) {
  const lanes = lanesOf(options), databases = databasesNamed(environment, options.prefix, options.port);
  mkdirSync(options.logs, { recursive: true });
  const started = Date.now(), seconds = () => `${Math.round((Date.now() - started) / 1000)} s`;
  await pull(docker, options.image, wait);
  try {
    const pids = await Promise.all(lanes.map(({ name }) => openLane(docker, name, options, databases, wait)));
    console.log(`${lanes.length} lanes, each with a PostgreSQL and ${databases.length} databases of its own, after ${seconds()}.`);
    const codes = await Promise.all(lanes.map(async ({ says, name, command }, index) => {
      const code = await inLane(pids[index], command, { log: join(options.logs, `${name}.log`), minutes: options.minutes });
      console.log(`${says}: ${code === 0 ? 'passed' : `FAILED (exit ${code})`} after ${seconds()}.`);
      return code;
    }));
    for (const [index, { says, name }] of lanes.entries()) {
      const passed = codes[index] === 0;
      // The output of a lane that failed is not folded away.
      console.log(passed ? `::group::${says}` : `\n${says}, which failed:`);
      console.log(readFileSync(join(options.logs, `${name}.log`), 'utf8').trimEnd());
      if (passed) console.log('::endgroup::');
    }
    if (options.mergeInto !== null) {
      const files = Array.from({ length: options.lanes }, (_, index) => options.mergeInto.replace('{lane}', String(index + 1)));
      const missing = files.filter((file) => !existsSync(file));
      // Without one joined report the check that reads it refuses, so a lane that never wrote its own cannot pass unseen.
      if (missing.length > 0) { console.log(`::error::No report from ${missing.join(' and ')}, so none is joined.`); return 1; }
      writeFileSync(options.mergeInto.replace('-{lane}', ''), JSON.stringify(mergedReport(files.map((file) => JSON.parse(readFileSync(file, 'utf8'))))));
    }
    return codes.every((code) => code === 0) ? 0 : 1;
  } finally {
    await Promise.allSettled(lanes.map(({ name }) => docker('rm', '--force', '--volumes', name)));
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    process.exitCode = await runLanes(readArguments(process.argv.slice(2)));
  } catch (error) {
    console.error(`::error::The lanes did not run: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
