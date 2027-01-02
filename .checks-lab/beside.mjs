// One small mistake at a time, asked of two forms at once: the tests as they are now, and the test files as they were before, which stand
// in the same folder of this copy as "zz-before-<name>". Who notices it in each form?
//   node beside.mjs <web|api> <rows file> <out folder> <lane> <lanes>      in the copy at LAB_COPY; paths are named from the package's folder
// rows: [{ name, file, from, to, tests: [files], old: [files], also?: [{ file, from, to }] }]  ("also": the same mistake in the old form of a file)
// LAB_EXTRA: further test files that lane 1 runs once as they are, with nothing planted.
// LAB_FRESH=1: the databases that the files name are made anew before each run, every table laid (broken-pg.mjs in the package's folder).
// First every file is run by itself as it is. A file in which fewer cases run than then, and none of them is red, had a set-up that failed: that is a notice too, and is said as one.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { basename, join } from 'node:path';

const T = process.env.LAB_COPY, [pkg, rowsFile, out, lane, lanes] = process.argv.slice(2), P = `${T}/packages/${pkg}`;
const mine = JSON.parse(readFileSync(join(import.meta.dirname, rowsFile), 'utf8')).filter((_, k) => k % Number(lanes) === Number(lane) - 1);
const env = { ...process.env, CI: '1', NO_COLOR: '1', DOTENV_CONFIG_PATH: '/nowhere/no-settings.txt' };
delete env.DATABASE_URL; delete env.LAB_OUT;
const END = Date.now() + Number(process.env.LAB_MINUTES ?? 15) * 60_000, began = Date.now();
const at = () => `${new Date().toISOString().slice(11, 19)}, ${Math.round((Date.now() - began) / 1000)} s`;
const isOld = (file) => basename(file).startsWith('zz-before-');
const sum = (numbers) => numbers.reduce((all, one) => all + one, 0);

/** The databases that these files name are made anew. Says so when that fails: the answer then counts for nothing. */
function fresh(tests) {
  if (process.env.LAB_FRESH !== '1') return true;
  const done = spawnSync(process.execPath, ['broken-pg.mjs', 'fresh'], { cwd: P, encoding: 'utf8', env, input: tests.join('\n'), timeout: 120_000 });
  if (done.status === 0) return true;
  console.log(`   THE DATABASES WERE NOT MADE ANEW (${done.status}): ${((done.stdout ?? '') + (done.stderr ?? '')).slice(-400)}`); process.exitCode = 1;
  return false;
}

/** Runs the files in one go. Says how it ended and which cases were red, each with its file. */
function run(tests, limit) {
  const report = `${T}/beside-report.json`, laid = fresh(tests);
  let done;
  for (let go = 0; go < 3; go += 1) {
    rmSync(report, { force: true });
    done = spawnSync('bash', ['-c', 'echo 1000 > /proc/self/oom_score_adj 2> /dev/null; exec timeout -k 5 "$@"', 'beside', String(limit), process.execPath, 'node_modules/vitest/vitest.mjs', 'run', '-c', 'vitest.asked.config.ts', ...tests, '--reporter=default', '--reporter=json', `--outputFile=${report}`, '--testTimeout=60000', '--hookTimeout=120000'],
      { cwd: P, encoding: 'utf8', env, maxBuffer: 1e9 });
    if (!/Failed to start (?:forks|threads) worker|Timeout waiting for worker/.test((done.stdout ?? '') + (done.stderr ?? ''))) break;
  }
  const said = ((done.stdout ?? '') + (done.stderr ?? '')).replace(/\x1b\[[0-9;]*m/g, ''), words = said.slice(-1500), lines = said.split('\n');
  const fails = lines.flatMap((line, k) => (/^\s*FAIL\s/.test(line) ? [`${line.trim()} :: ${(lines.slice(k + 1, k + 5).find((one) => one.trim() !== '' && !/^\s*FAIL\s/.test(one)) ?? '').trim()}`] : []));
  const how = !laid ? 'no databases' : done.status === 124 || done.status === 137 ? 'out of time' : /Worker exited unexpectedly|heap out of memory|Channel closed/i.test(said) || done.status === null ? 'out of memory' : 'ended';
  if (!existsSync(report)) return { status: done.status, how, red: [], ran: {}, words, fails };
  const suites = JSON.parse(readFileSync(report, 'utf8')).testResults ?? [], file = (suite) => suite.name.replaceAll('\\', '/').split(`/packages/${pkg}/`).at(-1);
  const red = suites.flatMap((suite) => {
    const cases = suite.assertionResults ?? [];
    if (suite.status !== 'passed' && cases.every((one) => one.status !== 'failed')) return [{ file: file(suite), name: '(the file does not load)', says: String(suite.message ?? '').split('\n')[0].slice(0, 200) }];
    return cases.filter((one) => one.status === 'failed').map((one) => ({ file: file(suite), name: one.fullName, says: String(one.failureMessages?.[0] ?? '').split('\n')[0].slice(0, 200) }));
  });
  return { status: done.status, how, red, words, fails, ran: Object.fromEntries(suites.map((suite) => [file(suite), (suite.assertionResults ?? []).filter((one) => one.status === 'passed' || one.status === 'failed').length])) };
}

const answers = [], save = () => writeFileSync(join(out, `beside-${lane}.json`), JSON.stringify(answers, null, 1));
const extra = lane === '1' ? (process.env.LAB_EXTRA ?? '').split(' ').filter((one) => one !== '') : [];
const files = [...new Set([...mine.flatMap((row) => [...row.tests, ...row.old]), ...extra])], missing = files.filter((file) => !existsSync(`${P}/${file}`));
const key = (one) => `${one.file} > ${one.name}`, known = new Set(), cleanRan = {};
for (const file of files.filter((one) => !missing.includes(one))) {
  const r = run([file], 900), cases = r.ran[file] ?? 0, green = r.status === 0 && cases > 0;
  cleanRan[file] = cases; for (const one of r.red) known.add(key(one));
  console.log(`## ${green ? 'green' : 'NOT GREEN'} with nothing planted | ${file} | ${cases} cases | ${at()}`);
  if (!green) { process.exitCode = 1; for (const one of r.red.slice(0, 5)) console.log(`   RED WITH NOTHING PLANTED: ${one.name} :: ${one.says}`); for (const one of r.fails.slice(0, 3)) console.log(`   ${one}`); if (r.red.length + r.fails.length === 0) console.log(r.words); }
  answers.push({ clean: true, file, status: r.status, how: r.how, cases, red: r.red, fails: green ? undefined : r.fails.slice(0, 5) }); save();
}
console.log(`## lane ${lane}: ${files.length} files, ${sum(Object.values(cleanRan))} cases with nothing planted | not there: ${missing.join(', ') || 'none'} | ${at()}`);
if (missing.length > 0) process.exitCode = 1;

for (const row of mine) {
  if (Date.now() > END) { answers.push({ name: row.name, answer: 'not reached' }); save(); console.log(`NOT REACHED | ${row.name}`); process.exitCode = 1; continue; }
  const changes = [{ file: row.file, from: row.from, to: row.to }, ...(row.also ?? [])], kept = new Map();
  let why = '';
  for (const { file, from, to } of changes) {
    const text = existsSync(`${P}/${file}`) ? readFileSync(`${P}/${file}`, 'utf8') : '';
    if (text.split(from).length !== 2) { why = `${file}: the text stands ${text.split(from).length - 1} times`; break; }
    if (!kept.has(file)) kept.set(file, text);
    writeFileSync(`${P}/${file}`, text.replace(from, () => to));
  }
  const started = Date.now(), asked = [...row.tests, ...row.old], r = why === '' ? run(asked, 300) : null;
  for (const [file, text] of kept) writeFileSync(`${P}/${file}`, text);
  if (r === null) { answers.push({ name: row.name, answer: 'not planted', why }); save(); console.log(`NOT PLANTED | ${row.name} | ${why}`); process.exitCode = 1; continue; }
  const stopped = r.how !== 'ended' ? [] : asked.filter((file) => (r.ran[file] ?? 0) < (cleanRan[file] ?? 0) && !r.red.some((one) => one.file === file))
    .map((file) => ({ file, name: `(its set-up failed: ${cleanRan[file] - (r.ran[file] ?? 0)} of ${cleanRan[file]} cases did not run)`, says: (r.fails.find((one) => one.includes(basename(file))) ?? 'no word').slice(0, 300) }));
  const red = [...r.red.filter((one) => !known.has(key(one))), ...stopped], now = red.filter((one) => !isOld(one.file)), before = red.filter((one) => isOld(one.file));
  const answer = r.how !== 'ended' ? r.how : r.status !== 0 && red.length === 0 ? 'red without a name' : row.old.length === 0 ? (now.length > 0 ? 'NOTICED' : 'NEITHER') : now.length > 0 && before.length > 0 ? 'BOTH' : now.length > 0 ? 'ONLY NOW' : before.length > 0 ? 'LOST' : 'NEITHER';
  if (!['BOTH', 'ONLY NOW', 'NOTICED'].includes(answer)) process.exitCode = 1;
  answers.push({ name: row.name, answer, now: now.slice(0, 12), before: before.slice(0, 12), red: [now.length, before.length], ran: r.ran, fails: r.fails.slice(0, 6), words: r.how === 'ended' && answer !== 'red without a name' ? undefined : r.words }); save();
  console.log(`${answer} | ${row.name} | now ${now.length}, before ${before.length} | ${Math.round((Date.now() - started) / 1000)} s | ${at()}`);
  for (const [form, list] of [['now', now], ['before', before]]) for (const one of list.slice(0, 2)) console.log(`   ${form}: ${basename(one.file)} > ${one.name.slice(0, 170)} :: ${one.says.slice(0, 160)}`);
  if (answer === 'red without a name') console.log(r.words);
}
const counted = {}; for (const one of answers) if (one.answer !== undefined) counted[one.answer] = (counted[one.answer] ?? 0) + 1;
console.log(`# ${pkg} ${rowsFile}, lane ${lane} of ${lanes}: ${mine.length} mistakes: ${JSON.stringify(counted)} | ${at()}`);
