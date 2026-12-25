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
  console.log(`${k.padEnd(34)} n${rows.length} | paint ${v((r) => r.firstPaint)} | words ${v((r) => r.ready)} [${sorted(rows.map((r) => r.ready)).join(" ")}] | more ${v((r) => r.more)} [${sorted(rows.map((r) => r.more)).join(" ")}] | frame ${v((r) => r.marks?.frame)} waiting ${v((r) => r.marks?.waiting)} | whole ${v((r) => r.whole)} | largest ${v((r) => r.largest?.at)} | type ${v((r) => r.type)} | alive ${v((r) => r.alive)} lost ${v((r) => r.lost)} | shift ${mid(rows.map((r) => r.shift))} | blocked ${v((r) => r.blocked)} script ${mid(rows.map((r) => r.scriptMs))} | ${mid(rows.map((r) => r.requests))} files ${mid(rows.map((r) => r.kb))} kB${rows.some((r) => r.failed) ? ` FAILED ${rows.filter((r) => r.failed).length}: ${rows.find((r) => r.failed).failed}` : ""}`);
}
// What the page said while its line was dead, and the questions to the API in order: when each went out and came back.
for (const [k, rows] of [...all].sort()) {
  if (rows[0].told) for (const r of rows) console.log(`TOLD ${k}: dead from ${r.deadAt} to ${r.backAt} ms: ${r.told.map(([at, words]) => `${at} "${words.slice(0, 110)}"`).join(" | ")}`);
  else if (!/office|phone again/u.test(k)) console.log(`ASKED ${k}: ${rows[0].files.filter((f) => /\/\/api\./u.test(f.url)).map((f) => `${new URL(f.url).pathname.replace(/[A-Za-z0-9_-]{30,}/gu, "<token>")} ${f.from}-${f.to ?? f.failed}`).join("; ")}`);
}
