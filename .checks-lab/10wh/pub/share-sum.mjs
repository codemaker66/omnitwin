// One table for each engine and line: the live site beside the two small servers. Middle of the visits; ms after the visit is begun.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
const dir = process.argv[2], mid = (l) => { const s = l.filter((x) => Number.isFinite(x)).sort((a, b) => a - b); return s.length === 0 ? null : s[Math.floor(s.length / 2)]; };
const rows = readdirSync(dir).filter((f) => /^share-.*\.json$/u.test(f)).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8"))).filter((r) => r.failed === undefined);
export function filesOf(r) {
  const own = new Set(r.kinds.own), sheets = new Set(r.kinds.sheets), app = new Set(r.kinds.app);
  const kind = (p) => p === "/" ? "document" : sheets.has(p) ? "sheet" : app.has(p) || /\/react-vendor-/u.test(p) ? "app" : own.has(p) ? "page" : p.includes("/ladder/grand-hall-room") ? "photo" : p.endsWith(".woff2") ? "font" : "other";
  const from = r.engine === "chromium" ? r.streams.map((s) => ({ path: s.path, asked: s.asked, first: s.first, last: s.last, bytes: s.got, n: s.n, priority: s.priority, weight: s.weight, cache: s["x-vercel-cache"] }))
    : r.timing.filter((f) => f.asked !== null || f.start !== null).map((f) => ({ path: f.path, asked: f.asked ?? f.start, first: f.first, last: f.last, bytes: f.bytes }));
  const once = new Map(); for (const f of from) if (f.last !== undefined && f.last !== null && !once.has(f.path)) once.set(f.path, { ...f, kind: kind(f.path) });
  return [...once.values()].sort((a, b) => a.asked - b.asked);
}
const letter = { document: "D", sheet: "s", app: "a", page: "p", photo: "H", font: "f", other: "o" }, squeeze = (t) => t.replace(/(.)\1+/gu, (run, c) => `${c}${run.length}`);
for (const engine of ["chromium", "webkit"]) for (const line of ["oldphone", "phone"]) {
  const here = rows.filter((r) => r.engine === engine && r.line === line); if (here.length === 0) continue;
  console.log(`\nTABLE ${engine} ${line} (visits: ${["live", "site", "speak"].map((as) => `${as} ${here.filter((r) => r.as === as).length}`).join(", ")})`);
  for (const as of ["live", "site", "speak"]) {
    const all = here.filter((r) => r.as === as).map((r) => ({ r, files: filesOf(r) })); if (all.length === 0) continue;
    const show = (k) => { const l = all.map(({ files }) => files.filter((f) => f.kind === k)); return `${k} ${l[0].length}x asked ${mid(l.map((x) => Math.min(...x.map((f) => f.asked))))}..${mid(l.map((x) => Math.max(...x.map((f) => f.asked))))}, first byte ${mid(l.map((x) => Math.min(...x.map((f) => f.first))))}, LAST BYTE ${mid(l.map((x) => Math.max(...x.map((f) => f.last))))} [${l.map((x) => Math.max(...x.map((f) => f.last))).join(" ")}], ${mid(l.map((x) => Math.round(x.reduce((n, f) => n + f.bytes, 0) / 1000)))} kB`; };
    // Overtaken: of two files on the line at the same time, the one asked for first was whole last. Half-shared: the later one's first byte came before the earlier one's last.
    const pairs = all.map(({ files }) => { const l = files.filter((f) => ["sheet", "app", "page", "photo"].includes(f.kind)); let over = 0, shared = 0, of = 0; for (const a of l) for (const b of l) if (a.asked < b.asked && b.asked < a.last) { of += 1; if (b.last < a.last) over += 1; if (b.first < a.last) shared += 1; } return { over, shared, of }; });
    console.log(` ${as.padEnd(5)} | asked: ${[...new Set(all.map(({ files }) => squeeze(files.map((f) => letter[f.kind]).join(""))))].join("  ")} | whole: ${[...new Set(all.map(({ files }) => squeeze([...files].sort((a, b) => a.last - b.last).map((f) => letter[f.kind]).join(""))))].join("  ")} | of ${pairs.map((p) => p.of).join(" ")} pairs on the line together: overtaken ${pairs.map((p) => p.over).join(" ")}, begun before the other was whole ${pairs.map((p) => p.shared).join(" ")}`);
    for (const k of ["document", "sheet", "app", "page", "photo"]) console.log(`         ${show(k)}`);
    console.log(`         words ${mid(all.map(({ r }) => r.seen.words))}, can be used ${mid(all.map(({ r }) => r.seen.page))} [${all.map(({ r }) => r.seen.page).join(" ")}], photograph ${mid(all.map(({ r }) => r.seen.hall))} | line made in ${all.map(({ r }) => r.connect).join(" ")} ms | page's kB there when the photograph was whole, photograph's kB there when the page's own were whole: ${all.map(({ r, files }) => { if (r.pieces === undefined) return "-"; const by = new Map(files.map((f) => [f.n, f])), end = (k) => Math.max(...files.filter((f) => f.kind === k).map((f) => f.last)), sum = (k, until) => Math.round(r.pieces.filter(([t, n]) => t <= until && by.get(n)?.kind === k).reduce((x, [, , size]) => x + size, 0) / 1000); return `${sum("page", end("photo"))}/${sum("photo", end("page"))}`; }).join(" ")}`);
  }
  if (engine === "chromium") for (const as of ["live", "site", "speak"]) { const r = here.find((x) => x.as === as && x.go === 1) ?? here.find((x) => x.as === as); if (r === undefined) continue; const by = new Map(r.streams.map((s) => [s.n, s])), files = new Map(filesOf(r).map((f) => [f.n, f])), runs = [];
    for (const [t, n, size] of r.pieces) { const last = runs.at(-1); if (last?.n === n) { last.kb += size / 1000; last.to = t; } else runs.push({ n, kb: size / 1000, from: t, to: t }); }
    const name = (n) => `${letter[files.get(n)?.kind] ?? "?"}${n}`, until = Math.max(...[...files.values()].filter((f) => f.kind === "photo" || f.kind === "page").map((f) => f.last));
    console.log(` ${as.padEnd(5)} on the line, one visit: ${runs.filter((x) => x.from <= until).map((x) => `${name(x.n)} ${x.kb.toFixed(0)}`).slice(0, 90).join(" | ")}`);
    console.log(`         asked with: ${[...new Set([...by.values()].filter((s) => files.has(s.n)).map((s) => `${letter[files.get(s.n).kind]} "${s.priority}" weight ${s.weight}`))].join("; ")} | kept at the edge: ${JSON.stringify(Object.fromEntries(Object.entries(Object.groupBy([...by.values()], (s) => s["x-vercel-cache"] ?? "not said")).map(([k, l]) => [k, l.length])))}`); }
}
const names = (as) => new Set(rows.filter((r) => r.as === as).flatMap((r) => [...r.kinds.own, ...r.kinds.app, ...r.kinds.sheets].map((p) => p.split("/").pop()))), a = names("live"), b = names("site");
console.log(`\nthe same build: of ${a.size} files that the live page names, ${[...a].filter((n) => b.has(n)).length} have the same name (with its fingerprint) in the build beside it; others: ${[...a].filter((n) => !b.has(n)).join(" ")} against ${[...b].filter((n) => !a.has(n)).join(" ")}`);
