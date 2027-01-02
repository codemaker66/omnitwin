// One small mistake at a time in a copy of the server: who notices it?
//   node levels.mjs <now|before> <out folder> <lane> <lanes>      in the copy at LAB_COPY; test files are named from packages/api
// rows.json: [{ name, file, now: [from, to], before: [from, to], first?: { now, before } }]; levels.json: { now: [[test files], ...], before: [[test files]] }.
// The first list of files is asked first; the next one only while nobody has noticed. "before" asks only about what stayed open "now".
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { basename, join } from 'node:path';

const HERE = import.meta.dirname, T = process.env.LAB_COPY, API = `${T}/packages/api`;
const [state, out, lane, lanes] = process.argv.slice(2);
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const levels = read(`${HERE}/${process.env.LAB_LEVELS ?? 'levels.json'}`)[state];
let rows = read(`${HERE}/${process.env.LAB_ROWS ?? 'rows.json'}`);
if (state === 'before') {
  const now = join(out, '..', 'now'), open = new Set(readdirSync(now).filter((file) => /^asked-now-\d+\.json$/.test(file)).flatMap((file) => read(join(now, file))).filter((one) => one.answer !== undefined && one.answer !== 'noticed').map((one) => one.name));
  rows = rows.filter((row) => open.has(row.name));
}
// "now" the rows are shared out among all machines and their lanes; "before" holds only what this machine left open.
const SHARE = state === 'now' ? Number(process.env.LAB_SHARE ?? 0) : 0, SHARES = state === 'now' ? Number(process.env.LAB_SHARES ?? 1) : 1;
const mine = rows.filter((_, k) => k % (Number(lanes) * SHARES) === SHARE * Number(lanes) + Number(lane) - 1);
const env = { ...process.env, CI: '1', DOTENV_CONFIG_PATH: '/nowhere/no-settings.txt' };
delete env.DATABASE_URL;
const END = Date.now() + Number(process.env.LAB_MINUTES ?? 15) * 60_000;
const answers = [];
const save = () => writeFileSync(join(out, `asked-${state}-${lane}.json`), JSON.stringify(answers, null, 1));
const at = () => new Date().toISOString().slice(11, 19);

/** Runs the files. Says how it ended, which files were red and which cases. */
function run(tests, limit) {
  const report = `${T}/asked-report.json`;
  let done;
  for (let go = 0; go < 3; go += 1) {
    rmSync(report, { force: true });
    done = spawnSync('bash', ['-c', 'echo 1000 > /proc/self/oom_score_adj 2> /dev/null; exec timeout -k 5 "$@"', 'asked', String(limit), process.execPath, 'node_modules/vitest/vitest.mjs', 'run', '-c', 'vitest.asked.config.ts', ...tests, '--reporter=json', `--outputFile=${report}`, '--testTimeout=60000', '--hookTimeout=60000'],
      { cwd: API, encoding: 'utf8', env, maxBuffer: 1e9 });
    if (!/Failed to start (?:forks|threads) worker|Timeout waiting for worker/.test((done.stdout ?? '') + (done.stderr ?? ''))) break;
  }
  const late = done.status === 124 || done.status === 137;
  // A test process that came to its end by itself: out of memory, or ended by the watcher of the machine's memory. Said by name, for somebody to judge.
  const gone = /Worker exited unexpectedly|emitted error|heap out of memory|Channel closed/i.test((done.stdout ?? '') + (done.stderr ?? '')) || done.status === null;
  if (!existsSync(report)) return { status: done.status, late, gone, red: [], cases: [], ran: 0, tail: ((done.stdout ?? '') + (done.stderr ?? '')).slice(-1500) };
  const suites = read(report).testResults ?? [];
  const name = (suite) => suite.name.replaceAll('\\', '/').split('/packages/api/').at(-1);
  return {
    status: done.status, late, gone, tail: gone ? ((done.stdout ?? '') + (done.stderr ?? '')).slice(-600) : undefined,
    red: suites.filter((suite) => suite.status !== 'passed').map(name),
    cases: [
      ...suites.filter((suite) => suite.status !== 'passed' && (suite.assertionResults ?? []).length === 0).map((suite) => `${basename(suite.name)} does not load :: ${String(suite.message).split('\n')[0].slice(0, 160)}`),
      ...suites.flatMap((suite) => (suite.assertionResults ?? []).filter((one) => one.status === 'failed').map((one) => `${basename(suite.name)} > ${one.fullName} :: ${String(one.failureMessages?.[0] ?? '').split('\n')[0].slice(0, 160)}`)),
    ],
    ran: suites.reduce((sum, suite) => sum + (suite.assertionResults ?? []).filter((one) => one.status === 'passed' || one.status === 'failed').length, 0),
  };
}

// First every list as it is: a file that is red on its own is named and left out. A row's own first file stands in front of them.
const firsts = [...new Set(mine.map((row) => row.first?.[state]).filter((file) => file !== undefined))], own = new Map();
const asked = [];
for (const [k, list] of [...levels, ...firsts.map((file) => [file])].entries()) {
  const there = list.filter((file) => existsSync(`${API}/${file}`)), missing = list.filter((file) => !there.includes(file));
  let tests = there, clean = run(tests, 900);
  const leftOut = [...new Set(clean.red)];
  if (leftOut.length > 0) { const why = clean.cases; tests = there.filter((file) => !leftOut.includes(file)); clean = tests.length > 0 ? run(tests, 900) : clean; for (const line of why.slice(0, 6)) console.log(`   ${line}`); }
  const ok = clean.status === 0 && clean.ran > 0;
  console.log(`## ${state} list ${k + 1} as it is | ${ok ? 'green' : 'NOT GREEN'} | ${tests.length} files, ${clean.ran} cases | not there: ${missing.join(', ') || 'none'} | red on their own, left out: ${leftOut.join(', ') || 'none'} | ${at()}`);
  answers.push({ state, list: k + 1, control: ok, files: tests, cases: clean.ran, missing, leftOut }); save();
  if (!ok) { console.log(clean.tail ?? clean.cases.slice(0, 4).join('\n')); process.exitCode = 1; }
  if (k < levels.length) asked.push(ok ? tests : []); else own.set(list[0], ok ? tests : []);
}
for (const row of mine) {
  if (Date.now() > END) { answers.push({ state, name: row.name, answer: 'not reached' }); process.exitCode = 1; continue; }
  const path = `${T}/${row.file}`, head = readFileSync(path, 'utf8'), [from, to] = row[state];
  if (head.split(from).length !== 2) { console.log(`NOT PLAYED ${state} ${row.name}: stands ${head.split(from).length - 1} times`); answers.push({ state, name: row.name, answer: 'not played' }); save(); process.exitCode = 1; continue; }
  writeFileSync(path, head.replace(from, () => to));
  const started = Date.now();
  let answer = 'OPEN', who = [], list = 0, ran = 0;
  const first = own.get(row.first?.[state]);
  for (const [k, tests] of (first === undefined ? asked : [first, ...asked.map((files) => files.filter((file) => !first.includes(file)))]).entries()) {
    if (tests.length === 0) continue;
    const r = run(tests, 240);
    ran += r.ran;
    if (r.late || (r.status !== 0 && (r.gone || r.cases.length === 0))) { answer = r.gone ? 'out of memory' : r.late ? 'out of time' : 'no word'; who = [r.tail ?? '', ...r.cases]; list = k + 1; if (answer === 'no word') continue; break; }
    if (r.status !== 0) { answer = 'noticed'; who = r.cases; list = k + 1; break; }
  }
  writeFileSync(path, head);
  answers.push({ state, name: row.name, answer, list, by: who.slice(0, 6), red: who.length, ran }); save();
  if (answer !== 'noticed' || list > 1) { console.log(`${row.name} | ${answer}${list > 0 ? ` by list ${list}` : ''} | ${ran} cases, ${Math.round((Date.now() - started) / 1000)} s | ${at()}`); for (const line of who.slice(0, 3)) console.log(`   ${line.slice(0, 300)}`); }
}
save();
const sum = {}; for (const one of answers) if (one.answer !== undefined) { const key = one.answer === 'noticed' ? `noticed by list ${one.list}` : one.answer; sum[key] = (sum[key] ?? 0) + 1; }
console.log(`# ${state}, lane ${lane} of ${lanes}: ${mine.length} mistakes: ${JSON.stringify(sum)}; ended ${at()}`);
