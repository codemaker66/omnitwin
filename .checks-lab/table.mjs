// Before and after side by side, from every run's JSON: median / 90th percentile, and what went wrong.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
const root = process.argv[2];
const rank = (times, share) => { const s = [...times].sort((a, b) => a - b); return s.length === 0 ? "-" : String(Math.round(s[Math.max(0, Math.ceil(share * s.length) - 1)])); };
for (const set of readdirSync(root).sort()) {
  const all = {}; const faults = {}; const held = [];
  for (const side of ["before", "after"]) {
    let files = []; try { files = readdirSync(join(root, set, side)).filter((f) => f.endsWith(".json")); } catch { continue; }
    for (const f of files) for (const [move, got] of Object.entries(JSON.parse(readFileSync(join(root, set, side, f), "utf8")).results)) {
      for (const kind of ["cold", "warm", "back"]) { ((all[move] ??= {})[kind] ??= { before: [], after: [] })[side].push(...got[kind].map((r) => r.total)); held.push(...got[kind].map((r) => r.timer).filter((ms) => ms !== undefined)); }
      for (const text of got.faults) (faults[`${move} ${side}`] ??= []).push(text);
    }
  }
  console.log(`== ${set}: median / 90th percentile in ms, before -> after (runs)`);
  for (const [move, kinds] of Object.entries(all)) console.log(`${move.padEnd(17)} ${Object.entries(kinds).map(([kind, t]) => `${kind} ${rank(t.before, 0.5)}/${rank(t.before, 0.9)} -> ${rank(t.after, 0.5)}/${rank(t.after, 0.9)} (${t.before.length},${t.after.length})`.padEnd(46)).join(" ")}`);
  console.log(`a timer set at the press ran after ${rank(held, 0.5)} ms, nine in ten within ${rank(held, 0.9)}, the longest ${rank(held, 1)} (${String(held.length)})`);
  for (const [where, texts] of Object.entries(faults)) console.log(`  went wrong, ${where}, ${texts.length} times: ${texts[0].slice(0, 700)}`);
}
