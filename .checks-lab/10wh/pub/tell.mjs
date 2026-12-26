// What the films say, a line for each kind.   node tell.mjs <folder>
import { readFileSync, readdirSync } from "node:fs";
const by = new Map(), mid = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];
for (const f of readdirSync(process.argv[2]).filter((n) => n.endsWith(".json"))) { const k = f.replace(/-\d+\.json$/, ""); by.set(k, [...(by.get(k) ?? []), JSON.parse(readFileSync(`${process.argv[2]}/${f}`))]); }
for (const [k, films] of [...by].sort()) {
  const rows = films.map((j) => { const t = j.change + j.shift, gone = j.nameless.map(([at]) => at - t).filter((at) => at > -80); return { gone, jump: j.jumps.filter(([at]) => at >= j.change - 30).reduce((n, [, v]) => n + v, 0), most: Math.max(0, ...j.places.filter(([at]) => at >= j.change - 30).map(([, w]) => JSON.parse(w)).map((w, i, all) => i === 0 ? 0 : Math.max(...[2, 3, 4, 5].map((n) => w[n] === null || all[i - 1][n] === null ? 0 : Math.abs(w[n] - all[i - 1][n]))))), type: j.type }; });
  const hit = rows.filter((r) => r.gone.length > 0);
  console.log(`FACESS | ${k}: the name is missing in ${hit.length} of ${rows.length} films, frames in each: ${hit.map((r) => r.gone.length).sort((a, b) => a - b).join(" ") || "-"}, at the latest ${Math.max(0, ...hit.flatMap((r) => r.gone))} ms after the change | the screen stood in ${[...new Set(rows.map((r) => r.type))].join(" and ")} | jumps, as Chrome counts them ${mid(rows.map((r) => r.jump)).toFixed(4)} (most ${Math.max(...rows.map((r) => r.jump)).toFixed(4)}) | the furthest a line of words moves at once: ${mid(rows.map((r) => r.most))} px (most ${Math.max(...rows.map((r) => r.most))})`);
}
