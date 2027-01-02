// node bp-mem.mjs <file to write to> : watches the memory of a hosted machine while the groups run side by side.
// A machine that has none left is taken away whole, with everything its groups had found (two of three on 31 December). So, while less than FREE_MB is left, the largest test process is ended,
// if it holds more than BIG_MB: the round then sees "the process came to its end by itself" and goes on with a sixth of the places at a time. A process with one place holds far less than BIG_MB,
// unless that place makes it grow without end: then "the whole file stops" is the right answer for it.
// Once a minute, and whenever it acts, it writes a line: what is left, and what the largest processes hold.
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
const [out] = process.argv.slice(2), PROC = process.env.BROKEN_PROC ?? '/proc', FREE_MB = Number(process.env.BROKEN_FREE_MB ?? 2000), BIG_MB = Number(process.env.BROKEN_BIG_MB ?? 2000), EVERY = Number(process.env.BROKEN_EVERY_MS ?? 1000);
const read = (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } }; const mb = (text, name) => Math.round(Number(new RegExp(`^${name}:\\s+(\\d+) kB`, 'mu').exec(text)?.[1] ?? NaN) / 1024);
const say = (x) => { try { appendFileSync(out, `${new Date().toISOString().slice(11, 19)} ${x}\n`); } catch { /* the folder has gone: the run is over */ process.exit(0); } };
function processes() { const l = []; for (const d of readdirSync(PROC)) { if (!/^\d+$/u.test(d)) continue; const held = mb(read(`${PROC}/${d}/status`), 'VmRSS'); if (!(held > 100)) continue;
  const words = read(`${PROC}/${d}/cmdline`).split('\0'); const test = words.some((w) => /vitest[\\/]dist[\\/]workers[\\/]|vitest[\\/]vitest\.mjs$/u.test(w)); const group = /(?:^|\0)BROKEN_CACHE=-?([^\0]*)/u.exec(read(`${PROC}/${d}/environ`))?.[1] ?? '?';
  l.push({ pid: Number(d), held, test, group }); } return l.sort((a, b) => b.held - a.held); }
const told = (l) => l.slice(0, 8).map((p) => `${p.held} MB ${p.test ? 'test' : 'other'} of group ${p.group}`).join(', ');
let last = 0, least = Infinity, ended = 0; const total = mb(read(`${PROC}/meminfo`), 'MemTotal'); if (!(total > 0)) { say('no memory figures on this machine: nothing is watched'); process.exit(0); } say(`${total} MB in all; a test process is ended when less than ${FREE_MB} MB are left and it holds more than ${BIG_MB} MB`);
function look() { const free = mb(read(`${PROC}/meminfo`), 'MemAvailable'); if (!(free >= 0)) return; least = Math.min(least, free);
  if (free < FREE_MB) { const l = processes(), big = l.find((p) => p.test && p.held > BIG_MB); if (big) { ended += 1; say(`${free} MB left: ENDED the test process of group ${big.group}, ${big.held} MB (${ended} so far); before it: ${told(l)}`); try { process.kill(big.pid, 'SIGKILL'); } catch (e) { say(`it was already gone: ${e.code}`); } return; }
    if (Date.now() - last > 15000) { last = Date.now(); say(`${free} MB left, and no test process holds more than ${BIG_MB} MB: ${told(l)}`); } return; }
  if (Date.now() - last > 60000) { last = Date.now(); say(`${free} MB left (least so far ${least}); ${told(processes())}`); } }
look(); const t = setInterval(look, EVERY); for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { clearInterval(t); say(`over: least left ${least} MB, ended ${ended} test processes`); process.exit(0); });
