// The reviewer's own planted mistakes in the repository's own tools (plain "node --test" and Python's unittest), one at a time, in a
// copy of the very commit: first each group of tests as it is, which has to be green, then one mistake at a time.
//   node plant.mjs dry            does every row's old text still stand exactly once in this commit?
//   node plant.mjs <group ...>    plays the groups named, in the copy at LAB_COPY
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const HERE = `${process.env.LAB_HERE}/`, T = process.env.LAB_COPY, F = JSON.parse(readFileSync(`${HERE}files.json`, 'utf8')), G = JSON.parse(readFileSync(`${HERE}groups.json`, 'utf8'));
const lf = (text) => text.replaceAll('\r\n', '\n');
const rows = [];
for (const block of lf(readFileSync(`${HERE}rows-node.txt`, 'utf8')).split(/^%% /m).slice(1)) {
  const [head, ...rest] = block.split('\n'), group = head.split(' ')[0], changes = [];
  for (const part of rest.join('\n').split(/^@@$/m)) {
    const m = /^\n*@(\w+)\n([\s\S]*?)\n=>\n?([\s\S]*?)\n?$/.exec(part);
    if (m !== null) { if (F[m[1]] === undefined) throw new Error(`no such file: ${m[1]}`); changes.push([F[m[1]], m[2], m[3]]); }
  }
  if (changes.length === 0) throw new Error(`no change in: ${head}`);
  if (G[group] === undefined) throw new Error(`no such group: ${group}`);
  rows.push({ group, name: head.slice(group.length + 1), changes });
}
const only = process.argv.slice(2), dry = only[0] === 'dry', wanted = dry ? rows : rows.filter((row) => only.includes(row.group));
const real = Object.fromEntries([...new Set(wanted.flatMap((row) => row.changes.map(([file]) => file)))].map((file) => [file, readFileSync(`${T}/${file}`, 'utf8')]));
const head = Object.fromEntries(Object.entries(real).map(([file, text]) => [file, lf(text)]));
const times = (text, part) => text.split(part).length - 1;
if (dry) {
  let bad = 0;
  for (const { group, name, changes } of rows) for (const [file, old] of changes) if (times(head[file], old) !== 1) { bad += 1; console.log(`[${group}] ${name} | stands ${times(head[file], old)} times in ${file}: ${old.slice(0, 90).replaceAll('\n', '\\n')}`); }
  console.log(`# dry: ${rows.length} rows, ${bad} do not stand exactly once`);
  process.exit(0);
}
const count = { noticed: 0, open: [], broken: 0, late: 0, notPlayed: 0 }, END = Date.now() + Number(process.env.LAB_MINUTES ?? 20) * 60_000, notReached = [];
let red = null;
const play = (group, name, changes) => {
  for (const [file, old] of changes) if (times(head[file], old) !== 1) { count.notPlayed += 1; console.log(`\n## [${group}] ${name} | NOT PLAYED, stands ${times(head[file], old)} times: ${old.slice(0, 80)}`); return; }
  const now = {}; for (const [file, old, next] of changes) { now[file] = (now[file] ?? head[file]).replace(old, () => next); writeFileSync(`${T}/${file}`, now[file]); }
  const [pack, tests] = G[group], limit = changes.length === 0 ? '600' : '240';
  const words = pack === 'python' ? ['python3', '-X', 'utf8', ...tests] : [process.execPath, '--test', '--test-reporter=tap', ...tests];
  const r = spawnSync('timeout', ['-k', '5', limit, ...words], { cwd: T, encoding: 'utf8', env: process.env, maxBuffer: 1e9 });
  for (const [file] of changes) writeFileSync(`${T}/${file}`, real[file]);
  const out = ((r.stdout ?? '') + (r.stderr ?? '')).replace(/\x1b\[[0-9;]*m/g, ''), late = r.status === 124 || r.status === 137;
  const reds = pack === 'python' ? [...out.matchAll(/^(?:FAIL|ERROR): (.*)$/gm)].map((m) => m[1]) : [...out.matchAll(/^not ok \d+ - (.*)$/gm)].map((m) => m[1]).filter((one) => !/\.mjs$/.test(one));
  const tally = pack === 'python' ? (/^Ran \d+ tests?.*$/m.exec(out) ?? ['no tests'])[0] : `${(/^# pass \d+$/m.exec(out) ?? ['# pass ?'])[0].slice(2)}, ${(/^# fail \d+$/m.exec(out) ?? ['# fail ?'])[0].slice(2)}, ${(/^# skipped \d+$/m.exec(out) ?? ['# skipped ?'])[0].slice(2)}`;
  console.log(`\n## [${group}] ${name} | ${late ? 'OUT OF TIME' : `exit ${r.status}`} | ${tally} | ${new Date().toISOString().slice(11, 19)}`);
  for (const line of reds.slice(0, 3)) console.log(`   ${line.slice(0, 200)}`);
  if (changes.length === 0) { if (r.status !== 0) { console.log(out.slice(-2500)); red = group; } return; }
  if (late) count.late += 1;
  else if (r.status === 0) count.open.push(`[${group}] ${name}`);
  else if (reds.length === 0) { count.broken += 1; console.log('   BROKEN FILE, no answer'); console.log(out.slice(-500)); }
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
const back = Object.entries(real).every(([file, text]) => readFileSync(`${T}/${file}`, 'utf8') === text);
console.log(`# all put back ${back} ${new Date().toISOString()}`); if (!back) process.exitCode = 1;
