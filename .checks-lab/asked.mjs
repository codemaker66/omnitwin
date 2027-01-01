// Small mistakes, one at a time, in a copy of the web app: does any of the test files asked notice it?
//   node asked.mjs <before|now> <out folder> <group ...>      in the copy at LAB_COPY
// rows.json: [{ group, name, before: [{ file, from, to }], now: [...] }]; groups.json: { group: [test files] }.
// First the group's files as they are: a file that is red on its own is named and left out. Then one mistake at a time; every file is put back.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { basename, join } from 'node:path';

const HERE = import.meta.dirname, T = process.env.LAB_COPY, WEB = `${T}/packages/web`;
const [state, out, ...mine] = process.argv.slice(2);
const rows = JSON.parse(readFileSync(`${HERE}/rows.json`, 'utf8')), groups = JSON.parse(readFileSync(`${HERE}/groups.json`, 'utf8'));
const env = { ...process.env, CI: '1', DOTENV_CONFIG_PATH: '/nowhere/no-settings.txt' };
delete env.DATABASE_URL;
const END = Date.now() + Number(process.env.LAB_MINUTES ?? 15) * 60_000;
const answers = [];
const save = () => writeFileSync(join(out, `asked-${state}-${mine[0]}.json`), JSON.stringify(answers, null, 1));
const at = () => new Date().toISOString().slice(11, 19);

/** Runs the files. Says how it ended, which files were red and which cases. */
function run(tests, limit) {
  const report = `${T}/asked-report.json`;
  let done;
  for (let go = 0; go < 3; go += 1) {
    rmSync(report, { force: true });
    done = spawnSync('timeout', ['-k', '5', String(limit), process.execPath, 'node_modules/vitest/vitest.mjs', 'run', '-c', 'vitest.asked.config.ts', ...tests, '--reporter=json', `--outputFile=${report}`, '--testTimeout=60000', '--hookTimeout=60000'],
      { cwd: WEB, encoding: 'utf8', env, maxBuffer: 1e9 });
    if (!/Failed to start (?:forks|threads) worker|Timeout waiting for worker/.test((done.stdout ?? '') + (done.stderr ?? ''))) break;
  }
  const late = done.status === 124 || done.status === 137;
  if (!existsSync(report)) return { status: done.status, late, red: [], cases: [], ran: 0, tail: ((done.stdout ?? '') + (done.stderr ?? '')).slice(-1500) };
  const suites = JSON.parse(readFileSync(report, 'utf8')).testResults ?? [];
  const name = (suite) => suite.name.replaceAll('\\', '/').split('/packages/web/').at(-1);
  return {
    status: done.status, late,
    red: suites.filter((suite) => suite.status !== 'passed').map(name),
    notLoaded: suites.filter((suite) => suite.status !== 'passed' && (suite.assertionResults ?? []).length === 0).map((suite) => `${name(suite)}: ${String(suite.message).split('\n')[0].slice(0, 200)}`),
    cases: suites.flatMap((suite) => (suite.assertionResults ?? []).filter((one) => one.status === 'failed').map((one) => `${basename(suite.name)} > ${one.fullName} :: ${String(one.failureMessages?.[0] ?? '').split('\n')[0].slice(0, 160)}`)),
    ran: suites.reduce((sum, suite) => sum + (suite.assertionResults ?? []).filter((one) => one.status === 'passed' || one.status === 'failed').length, 0),
  };
}

for (const group of mine) {
  const asked = groups[group].filter((file) => existsSync(`${WEB}/${file}`)), missing = groups[group].filter((file) => !asked.includes(file));
  let tests = asked, clean = run(tests, 900);
  const leftOut = [...new Set(clean.red)];
  if (leftOut.length > 0) { tests = asked.filter((file) => !leftOut.includes(file)); const why = [...(clean.notLoaded ?? []), ...clean.cases]; clean = run(tests, 900); clean.why = why; }
  const ok = clean.status === 0 && clean.ran > 0;
  console.log(`\n## ${state} [${group}] as it is | ${ok ? 'green' : 'NOT GREEN'} | ${tests.length} files, ${clean.ran} cases | not there: ${missing.join(', ') || 'none'} | red on their own, left out: ${leftOut.join(', ') || 'none'} | ${at()}`);
  if (clean.why !== undefined) for (const line of clean.why.slice(0, 6)) console.log(`   ${line}`);
  answers.push({ state, group, control: ok, files: tests, cases: clean.ran, missing, leftOut, why: clean.why ?? [] }); save();
  if (!ok) { console.log(clean.tail ?? clean.cases.slice(0, 4).join('\n')); process.exitCode = 1; continue; }
  for (const row of rows.filter((one) => one.group === group)) {
    if (Date.now() > END) { console.log(`NOT REACHED ${state} [${group}] ${row.name}`); answers.push({ state, group, name: row.name, answer: 'not reached' }); save(); process.exitCode = 1; continue; }
    const head = {}, changes = row[state];
    for (const { file } of changes) head[file] ??= readFileSync(`${T}/${file}`, 'utf8');
    const stands = changes.map(({ file, from }) => head[file].split(from).length - 1);
    if (stands.some((count) => count !== 1)) { console.log(`NOT PLAYED ${state} [${group}] ${row.name}: stands ${stands.join(', ')} times`); answers.push({ state, group, name: row.name, answer: 'not played' }); save(); process.exitCode = 1; continue; }
    const text = { ...head };
    for (const { file, from, to } of changes) text[file] = text[file].replace(from, () => to);
    for (const [file, now] of Object.entries(text)) writeFileSync(`${T}/${file}`, now);
    const r = run(tests, 420);
    for (const [file, was] of Object.entries(head)) writeFileSync(`${T}/${file}`, was);
    const answer = r.late ? 'out of time' : r.status === 0 ? 'OPEN' : 'noticed';
    console.log(`\n## ${state} [${group}] ${row.name} | ${answer} | ${r.cases.length} red of ${r.ran} | ${at()}`);
    for (const line of [...(r.notLoaded ?? []), ...r.cases].slice(0, 8)) console.log(`   ${line}`);
    if (r.tail !== undefined) console.log(r.tail);
    answers.push({ state, group, name: row.name, answer, cases: r.cases, notLoaded: r.notLoaded ?? [], ran: r.ran }); save();
  }
}
console.log(`\n# ${state} ${mine.join(' ')} ended ${at()}`);
