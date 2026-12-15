// T-876: what makes the warm-up leave its page before the redirected read is answered? One browser at a time.
import http from 'node:http';
import { spawn } from 'node:child_process';
import * as oldStands from './stands-old.ts';
import * as newStands from './stands-new.ts';
import warmOld from './warm-old.ts';
import warmNew from './warm-new.ts';
const block = (ms) => { const until = performance.now() + ms; while (performance.now() < until) { /* the process stalls */ } };
const forms = {
  old: { warm: warmOld, pair: () => oldStands.pair('its own origin', true) },
  new: { warm: warmNew, pair: () => newStands.pair('its own origin', true) },
};
// Stalls this process (the test process holds Playwright, its timers and the stand-in servers alike) a given time
// after the planner's page was answered.
const emit = http.Server.prototype.emit;
let stallAfter = null; let everything = false;
// The whole machine's stall: the browser's processes and this one are stopped together and let go together.
const stopAll = () => { spawn('sh', ['-c', `pkill -STOP -f 'ms-playwrigh[t]'; kill -STOP ${process.pid}; sleep 0.7; pkill -CONT -f 'ms-playwrigh[t]'; kill -CONT ${process.pid}`], { detached: true, stdio: 'ignore' }).unref(); };
http.Server.prototype.emit = function (name, request, ...rest) {
  if (name === 'request' && stallAfter !== null && request.url === '/plan/warm-up') setTimeout(() => { if (everything) stopAll(); else block(700); }, stallAfter);
  return emit.call(this, name, request, ...rest);
};
async function once(form) {
  const stands = await form.pair();
  const t = performance.now();
  let outcome;
  try { await form.warm({ projects: [{ use: { baseURL: stands.site.origin } }] }, () => {}); outcome = 'MISSED IT'; }
  catch (error) { outcome = /something other than a read/u.test(error.message) ? 'failed as it must' : `other: ${error.message.slice(0, 160)}`; }
  const took = (performance.now() - t) / 1000;
  const where = `asked of the site ${stands.site.seen.includes('GET /moved-file.json')}, arrived elsewhere ${stands.api.seen.length}`;
  await stands.close();
  return { outcome, took, where };
}
async function tally(label, name, n, after) {
  stallAfter = after;
  const seen = new Map(); const times = [];
  for (let i = 0; i < n; i += 1) { const r = await once(forms[name]); times.push(r.took); const k = `${r.outcome} (${r.where})`; seen.set(k, (seen.get(k) ?? 0) + 1); }
  console.log(`${new Date().toISOString().slice(11, 19)} ${name} ${label}: ${[...seen].map(([k, v]) => `${v}x ${k}`).join(' | ')}; ${Math.min(...times).toFixed(1)}-${Math.max(...times).toFixed(1)} s`);
}
for (const name of ['old', 'new']) {
  await tally('as it is', name, 10, null);
  for (const all of [false, true]) {
    everything = all;
    for (const after of [0, 5, 10, 15, 20, 30, 45]) await tally(`${all ? 'everything' : 'the test process'} stalled 0.7 s from ${after} ms after the page was answered`, name, 8, after);
  }
}
process.exit(0);
