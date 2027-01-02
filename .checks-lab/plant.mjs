// The reviewer's own planted mistakes, one at a time, in a copy of the very commit: first each group of tests as it is,
// which has to be green, then one mistake at a time. Every file is put back and compared.
//   node plant.mjs dry            does every row's old text still stand exactly once in this commit?
//   node plant.mjs <group ...>    plays the groups named, in the copy at LAB_COPY
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const HERE = `${process.env.LAB_HERE}/`, T = process.env.LAB_COPY, F = JSON.parse(readFileSync(`${HERE}files.json`, 'utf8')), G = JSON.parse(readFileSync(`${HERE}groups.json`, 'utf8'));
const rows = [];
for (const name of ['rows-api.txt', 'rows-web.txt']) if (existsSync(HERE + name)) for (const block of readFileSync(HERE + name, 'utf8').split(/^%% /m).slice(1)) {
  const [head, ...rest] = block.split('\n'), group = head.split(' ')[0], changes = [];
  for (const part of rest.join('\n').split(/^@@$/m)) { const m = /^\n*@(\w+)\n([\s\S]*?)\n=>\n?([\s\S]*?)\n?$/.exec(part); if (m !== null) { if (F[m[1]] === undefined) throw new Error(`no such file: ${m[1]}`); changes.push([F[m[1]], m[2], m[3]]); } }
  if (changes.length === 0) throw new Error(`no change in: ${head}`);
  rows.push({ group, name: head.slice(group.length + 1), changes });
}
const only = process.argv.slice(2), wanted = only[0] === 'dry' ? rows : rows.filter((row) => only.includes(row.group));
const head = Object.fromEntries([...new Set(wanted.flatMap((row) => row.changes.map(([file]) => file)))].map((file) => [file, readFileSync(`${T}/${file}`, 'utf8')]));
const times = (text, part) => text.split(part).length - 1;
if (only[0] === 'dry') {
  let bad = 0;
  for (const { group, name, changes } of rows) for (const [file, old] of changes) if (times(head[file], old) !== 1) { bad += 1; console.log(`[${group}] ${name} | stands ${times(head[file], old)} times in ${file.split('/').at(-1)}`); }
  console.log(`# dry: ${rows.length} rows, ${bad} do not stand exactly once`);
  process.exit(0);
}
const env = { ...process.env, CI: '1', DOTENV_CONFIG_PATH: '/nowhere/no-settings.txt' }; delete env.DATABASE_URL;
const count = { noticed: 0, open: [], broken: 0, late: 0, notPlayed: 0 };
// A part has a time limit of its own: whatever does not fit is named, and played another time.
const END = Date.now() + Number(process.env.LAB_MINUTES ?? 18) * 60_000, notReached = [];
let red = null;
// What the databases were made from: '' for the migrations as they are, a planted row's own text where the mistake stands in one.
const DATABASES = Object.keys(env).some((name) => /^VENVIEWER_[A-Z0-9_]*DATABASE_URL$/.test(name)); let made = null;
const inMigration = (changes) => changes.filter(([file]) => file.startsWith('packages/api/drizzle/')).map((change) => JSON.stringify(change)).join();
const prepared = (key) => {
  if (!DATABASES || made === key) return null;
  const r = spawnSync(process.execPath, [`${HERE}prepare.mjs`], { encoding: 'utf8', env, timeout: 240_000, maxBuffer: 1e8 });
  made = r.status === 0 ? key : null;
  return r.status === 0 ? null : ((r.stdout ?? '') + (r.stderr ?? '')).split('\n').filter((line) => /error/i.test(line)).slice(0, 2).join(' | ').slice(0, 300) || `exit ${r.status}`;
};
const play = (group, name, changes) => {
  for (const [file, old] of changes) if (times(head[file], old) !== 1) { count.notPlayed += 1; console.log(`\n## [${group}] ${name} | NOT PLAYED, stands ${times(head[file], old)} times: ${old.slice(0, 80)}`); return; }
  const now = {}; for (const [file, old, next] of changes) { now[file] = (now[file] ?? head[file]).replace(old, () => next); writeFileSync(`${T}/${file}`, now[file]); }
  const [pack, tests] = G[group], config = pack === 'types' ? [] : ['-c', 'vitest.lead.config.ts'];
  // `timeout` ends the whole group of processes: a planted mistake may loop without end.
  const once = () => spawnSync('timeout', ['-k', '5', changes.length === 0 ? '600' : '240', process.execPath, 'node_modules/vitest/vitest.mjs', 'run', ...config, ...tests, '--reporter=verbose', '--testTimeout=60000', '--hookTimeout=240000', '--maxWorkers=1', ...(changes.length === 0 ? [] : ['--bail=1'])],
    { cwd: `${T}/packages/${pack}`, encoding: 'utf8', env, maxBuffer: 1e9 });
  const refused = pack === 'api' ? prepared(inMigration(changes)) : null;
  if (refused !== null) {
    for (const [file] of changes) writeFileSync(`${T}/${file}`, head[file]);
    console.log(`\n## [${group}] ${name} | exit 1 | the migrations do not run: ${refused} | ${new Date().toISOString().slice(11, 19)}`);
    if (changes.length === 0) red = group; else count.noticed += 1;
    return;
  }
  let r = once(); for (let i = 0; i < 2 && /Failed to start (?:forks|threads) worker|Timeout waiting for worker/.test((r.stdout ?? '') + (r.stderr ?? '')); i += 1) r = once();
  for (const [file] of changes) writeFileSync(`${T}/${file}`, head[file]);
  const out = ((r.stdout ?? '') + (r.stderr ?? '')).replace(/\x1b\[[0-9;]*m/g, '');
  const reds = [...new Set((out.match(/^\s*(?:×|AssertionError|Error:|TypeError|Unhandled|ReferenceError|TestingLibraryElementError|SyntaxError|Transform failed).*$/gm) ?? []).map((line) => line.trim().slice(0, 230)))];
  const tally = (out.match(/^\s*Tests .*/m) ?? ['no tests'])[0].trim(), late = r.status === 124 || r.status === 137;
  console.log(`\n## [${group}] ${name} | ${late ? 'OUT OF TIME' : `exit ${r.status}`} | ${tally} | ${new Date().toISOString().slice(11, 19)}`);
  for (const line of reds.slice(0, 3)) console.log(`   ${line}`);
  if (changes.length === 0) { if (r.status !== 0) { console.log(out.slice(-1800)); red = group; } return; }
  if (late) count.late += 1;
  else if (r.status === 0) count.open.push(`[${group}] ${name}`);
  else if (!/\d+ failed/.test(tally)) { count.broken += 1; console.log('   BROKEN FILE, no answer'); if (reds.length === 0) console.log(out.slice(-500)); }
  else count.noticed += 1;
};
for (const group of only) {
  if (Date.now() > END) { notReached.push(...rows.filter((one) => one.group === group).map((one) => `[${group}] ${one.name}`)); continue; }
  red = null; play(group, 'as it is', []);
  if (red !== null) { console.log(`THE CONTROL IS RED, its mistakes are not played: ${red}`); process.exitCode = 1; continue; }
  for (const row of rows.filter((one) => one.group === group)) { if (Date.now() > END) notReached.push(`[${group}] ${row.name}`); else play(group, row.name, row.changes); }
}
console.log(`\n# noticed ${count.noticed}, open ${count.open.length}, broken ${count.broken}, out of time ${count.late}, not played ${count.notPlayed}`);
for (const one of count.open) console.log(`OPEN ${one}`);
for (const one of notReached) console.log(`NOT REACHED ${one}`);
const back = Object.entries(head).every(([file, text]) => readFileSync(`${T}/${file}`, 'utf8') === text);
console.log(`# all put back ${back} ${new Date().toISOString()}`); if (!back) process.exitCode = 1;
