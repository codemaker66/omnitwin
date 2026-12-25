// Puts the single goes together: node sum.mjs <results folder> [part of a name]. One line per label, device and visit: middle and worst of each thing, and the goes themselves for the two that matter.
import { readFileSync, readdirSync } from "node:fs";
const [dir, part = ""] = process.argv.slice(2);
const all = new Map();
for (const name of readdirSync(dir).filter((n) => /^visit-.*\.json$/u.test(n) && n.includes(part))) {
  const j = JSON.parse(readFileSync(`${dir}/${name}`, "utf8"));
  for (const r of j.rows) { const k = `${j.args.label} ${j.args.device} ${r.visit}`; if (!all.has(k)) all.set(k, []); all.get(k).push(r); }
}
const sorted = (l) => l.filter((x) => typeof x === "number").sort((a, b) => a - b);
const mid = (l) => { const s = sorted(l); return s.length ? s[Math.floor(s.length / 2)] : "-"; };
const max = (l) => { const s = sorted(l); return s.length ? s[s.length - 1] : "-"; };
for (const [k, rows] of [...all].sort()) {
  const v = (f) => `${mid(rows.map(f))}/${max(rows.map(f))}`;
  console.log(`${k.padEnd(34)} n${rows.length} | paint ${v((r) => r.firstPaint)} | words ${v((r) => r.ready)} [${sorted(rows.map((r) => r.ready)).join(" ")}] | more ${v((r) => r.more)} [${sorted(rows.map((r) => r.more)).join(" ")}] | largest ${v((r) => r.largest?.at)} | type ${v((r) => r.type)} | alive ${v((r) => r.alive)} lost ${v((r) => r.lost)} | shift ${mid(rows.map((r) => r.shift))} | blocked ${v((r) => r.blocked)} script ${mid(rows.map((r) => r.scriptMs))} | ${mid(rows.map((r) => r.requests))} files ${mid(rows.map((r) => r.kb))} kB${rows.some((r) => r.failed) ? ` FAILED ${rows.filter((r) => r.failed).length}: ${rows.find((r) => r.failed).failed}` : ""}`);
}
