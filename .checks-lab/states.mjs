// One small mistake at a time, put into two whole states of the web app: "now", the code and its tests as they are in this commit, and "then", both as they were
// before this change. Each state is asked by its own tests. Who notices it?
//   node states.mjs <rows file> <out folder> <lane> <lanes>      the two copies at LAB_COPIES/now and LAB_COPIES/then; paths are named from the package's folder
// rows: [{ name, tests: [files], now: { file, from, to }, then: { file, from, to } }]
// First every test file is run in both states as it is. A file in which fewer cases run than then, and none of them is red, had a set-up that failed: that is a notice too.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { basename, join } from 'node:path';

const [rowsFile, out, lane, lanes] = process.argv.slice(2), STATES = ['now', 'then'];
const copy = (state) => `${process.env.LAB_COPIES}/${state}`, P = (state) => `${copy(state)}/packages/web`;
const mine = JSON.parse(readFileSync(join(import.meta.dirname, rowsFile), 'utf8')).filter((_, k) => k % Number(lanes) === Number(lane) - 1);
const END = Date.now() + Number(process.env.LAB_MINUTES ?? 15) * 60_000, began = Date.now();
const at = () => `${new Date().toISOString().slice(11, 19)}, ${Math.round((Date.now() - began) / 1000)} s`;
const sum = (numbers) => numbers.reduce((all, one) => all + one, 0);

/** Runs the files of one state in one go. Says how it ended and which cases were red, each with its file. */
function run(state, tests, limit) {
  const report = `${copy(state)}/states-report.json`, env = { ...process.env, CI: '1', NO_COLOR: '1', DOTENV_CONFIG_PATH: '/nowhere/no-settings.txt', LAB_COPY: copy(state) };
  delete env.DATABASE_URL; delete env.LAB_OUT;
  let done;
  for (let go = 0; go < 3; go += 1) {
    rmSync(report, { force: true });
    done = spawnSync('bash', ['-c', 'echo 1000 > /proc/self/oom_score_adj 2> /dev/null; exec timeout -k 5 "$@"', 'states', String(limit), process.execPath, 'node_modules/vitest/vitest.mjs', 'run', '-c', 'vitest.asked.config.ts', ...tests, '--reporter=default', '--reporter=json', `--outputFile=${report}`, '--testTimeout=60000', '--hookTimeout=120000'],
      { cwd: P(state), encoding: 'utf8', env, maxBuffer: 1e9 });
    if (!/Failed to start (?:forks|threads) worker|Timeout waiting for worker/.test((done.stdout ?? '') + (done.stderr ?? ''))) break;
  }
  const said = ((done.stdout ?? '') + (done.stderr ?? '')).replace(/\x1b\[[0-9;]*m/g, ''), words = said.slice(-1500), lines = said.split('\n');
  const fails = lines.flatMap((line, k) => (/^\s*FAIL\s/.test(line) ? [`${line.trim()} :: ${(lines.slice(k + 1, k + 5).find((one) => one.trim() !== '' && !/^\s*FAIL\s/.test(one)) ?? '').trim()}`] : []));
  const how = done.status === 124 || done.status === 137 ? 'out of time' : /Worker exited unexpectedly|heap out of memory|Channel closed/i.test(said) || done.status === null ? 'out of memory' : 'ended';
  if (!existsSync(report)) return { status: done.status, how, red: [], ran: {}, words, fails };
  const suites = JSON.parse(readFileSync(report, 'utf8')).testResults ?? [], file = (suite) => suite.name.replaceAll('\\', '/').split('/packages/web/').at(-1);
  const red = suites.flatMap((suite) => {
    const cases = suite.assertionResults ?? [];
    if (suite.status !== 'passed' && cases.every((one) => one.status !== 'failed')) return [{ file: file(suite), name: '(the file does not load)', says: String(suite.message ?? '').split('\n')[0].slice(0, 200) }];
    return cases.filter((one) => one.status === 'failed').map((one) => ({ file: file(suite), name: one.fullName, says: String(one.failureMessages?.[0] ?? '').split('\n')[0].slice(0, 200) }));
  });
  return { status: done.status, how, red, words, fails, ran: Object.fromEntries(suites.map((suite) => [file(suite), (suite.assertionResults ?? []).filter((one) => one.status === 'passed' || one.status === 'failed').length])) };
}

const answers = [], save = () => writeFileSync(join(out, `states-${lane}.json`), JSON.stringify(answers, null, 1));
const files = [...new Set(mine.flatMap((row) => row.tests))], clean = { now: {}, then: {} };
for (const state of STATES) {
  for (const file of files) {
    const r = run(state, [file], 600), cases = r.ran[file] ?? 0, green = r.status === 0 && cases > 0;
    clean[state][file] = cases;
    console.log(`## ${green ? 'green' : 'NOT GREEN'} with nothing planted | ${state} | ${file} | ${cases} cases | ${at()}`);
    if (!green) { process.exitCode = 1; for (const one of r.red.slice(0, 5)) console.log(`   RED WITH NOTHING PLANTED: ${one.name} :: ${one.says}`); if (r.red.length === 0) console.log(r.words); }
    answers.push({ clean: true, state, file, status: r.status, how: r.how, cases, red: r.red }); save();
  }
}
console.log(`## lane ${lane}: ${files.length} files, ${sum(Object.values(clean.now))} cases now and ${sum(Object.values(clean.then))} then with nothing planted | ${at()}`);

for (const row of mine) {
  if (Date.now() > END) { answers.push({ name: row.name, answer: 'not reached' }); save(); console.log(`NOT REACHED | ${row.name}`); process.exitCode = 1; continue; }
  const started = Date.now(), said = {};
  for (const state of STATES) {
    const { file, from, to } = row[state], path = `${P(state)}/${file}`, text = existsSync(path) ? readFileSync(path, 'utf8') : '';
    if (text.split(from).length !== 2) { said[state] = { how: `not planted: the text stands ${text.split(from).length - 1} times in ${file}`, red: [] }; continue; }
    writeFileSync(path, text.replace(from, () => to));
    const r = run(state, row.tests, 300);
    writeFileSync(path, text);
    const stopped = r.how !== 'ended' ? [] : row.tests.filter((one) => (r.ran[one] ?? 0) < (clean[state][one] ?? 0) && !r.red.some((red) => red.file === one))
      .map((one) => ({ file: one, name: `(its set-up failed: ${clean[state][one] - (r.ran[one] ?? 0)} of ${clean[state][one]} cases did not run)`, says: (r.fails.find((fail) => fail.includes(basename(one))) ?? 'no word').slice(0, 300) }));
    said[state] = { how: r.how === 'ended' && r.status !== 0 && r.red.length + stopped.length === 0 ? 'red without a name' : r.how, red: [...r.red, ...stopped], words: r.how === 'ended' ? undefined : r.words };
  }
  const { now, then } = said, odd = STATES.filter((state) => said[state].how !== 'ended');
  const answer = odd.length > 0 ? odd.map((state) => `${state}: ${said[state].how}`).join('; ') : now.red.length > 0 && then.red.length > 0 ? 'BOTH' : now.red.length > 0 ? 'ONLY NOW' : then.red.length > 0 ? 'LOST' : 'NEITHER';
  if (!['BOTH', 'ONLY NOW'].includes(answer)) process.exitCode = 1;
  answers.push({ name: row.name, answer, now: now.red.slice(0, 12), then: then.red.slice(0, 12), red: [now.red.length, then.red.length], words: [now.words, then.words].filter((one) => one !== undefined) }); save();
  console.log(`${answer} | ${row.name} | now ${now.red.length}, then ${then.red.length} | ${Math.round((Date.now() - started) / 1000)} s | ${at()}`);
  for (const state of STATES) for (const one of said[state].red.slice(0, 2)) console.log(`   ${state}: ${basename(one.file)} > ${one.name.slice(0, 170)} :: ${one.says.slice(0, 160)}`);
}
const counted = {}; for (const one of answers) if (one.answer !== undefined) counted[one.answer] = (counted[one.answer] ?? 0) + 1;
console.log(`# ${rowsFile}, lane ${lane} of ${lanes}: ${mine.length} mistakes: ${JSON.stringify(counted)} | ${at()}`);
