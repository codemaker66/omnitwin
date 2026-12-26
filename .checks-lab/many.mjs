// Several builds side by side, from every run's JSON: median / 90th percentile, how long a timer set at the press waited, and what went wrong.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
const [root, ...sides] = process.argv.slice(2);
const rank = (times, share) => { const s = [...times].sort((a, b) => a - b); return s.length === 0 ? "-" : String(Math.round(s[Math.max(0, Math.ceil(share * s.length) - 1)])); };
const all = {}; const faults = {};
for (const side of sides) {
  let files = []; try { files = readdirSync(join(root, side)).filter((f) => f.endsWith(".json")); } catch { continue; }
  for (const f of files) for (const [move, got] of Object.entries(JSON.parse(readFileSync(join(root, side, f), "utf8")).results)) {
    for (const kind of ["cold", "warm", "back"]) (((all[move] ??= {})[kind] ??= {})[side] ??= []).push(...got[kind]);
    for (const text of got.faults) (faults[`${move} ${side}`] ??= []).push(text);
  }
}
for (const [move, kinds] of Object.entries(all)) for (const [kind, bySide] of Object.entries(kinds)) {
  console.log(`${move.padEnd(16)} ${kind.padEnd(5)} ${sides.map((side) => { const runs = bySide[side] ?? []; const t = runs.map((r) => r.total); const held = runs.map((r) => r.timer).filter((x) => x !== undefined); return `${side} ${rank(t, 0.5)}/${rank(t, 0.9)} (${String(t.length)}; timer ${rank(held, 0.5)}, at most ${rank(held, 1)})`; }).join("   ")}`);
}
for (const [where, texts] of Object.entries(faults)) console.log(`  went wrong, ${where}, ${String(texts.length)} times: ${texts[0].slice(0, 700)}`);
