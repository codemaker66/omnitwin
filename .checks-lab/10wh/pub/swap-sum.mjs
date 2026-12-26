// A = today's document, B = the change's, both with the live server's files. Go by go: B less A.   node swap-sum.mjs <results> [what to call them]
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
const dir = process.argv[2], mid = (l) => { const s = l.filter((x) => Number.isFinite(x)).sort((a, b) => a - b); return s.length === 0 ? NaN : s[Math.floor(s.length / 2)]; };
const rows = readdirSync(dir).filter((f) => /^swap-.*\.json$/u.test(f)).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8"))).filter((r) => r.go > 0);
const MBIT = { oldphone: 1.6, phone: 9, office: 50 };
/** The last byte of each kind of file, the photograph's kB that were there when the page's own files were whole, and what the edge did not have. */
function lastOf(r) {
  const own = new Set(r.kinds.own), sheets = new Set(r.kinds.sheets), app = new Set(r.kinds.app), kind = (p) => sheets.has(p) ? "sheet" : app.has(p) || /\/react-vendor-/u.test(p) ? "app" : own.has(p) ? "page" : p.includes("/ladder/grand-hall-room") ? "photo" : "other";
  const files = (r.streams ?? r.timing.map((f) => ({ ...f, asked: f.asked ?? f.start }))).map((f) => ({ ...f, kind: kind(f.path) })), end = (k) => Math.max(...files.filter((f) => f.kind === k && Number.isFinite(f.last)).map((f) => f.last)), begin = (k) => Math.min(...files.filter((f) => f.kind === k).map((f) => f.asked));
  const own_end = Math.max(end("app"), end("page")), photo = files.find((f) => f.kind === "photo");
  return { sheet: end("sheet"), app: end("app"), page: end("page"), photo: end("photo"), asked: `${begin("sheet")}/${begin("app")}/${begin("page")}/${begin("photo")}`, ahead: r.pieces === undefined || photo === undefined ? NaN : Math.round(r.pieces.filter(([t, n]) => n === photo.n && t <= own_end).reduce((x, [, , z]) => x + z, 0) / 1000), missed: files.filter((f) => f["x-vercel-cache"] === "MISS").length };
}
for (const engine of ["chromium", "webkit"]) for (const line of ["oldphone", "phone", "office"]) {
  const here = rows.filter((r) => r.engine === engine && r.line === line); if (here.length === 0) continue;
  const of = (as) => here.filter((r) => r.as === as).sort((a, b) => a.go - b.go), good = (r) => r.failed === undefined && !r.unfinished;
  console.log(`\n${process.argv[3] ?? "LIVE"} ${engine} ${line}: A ${of("A").filter(good).length} visits, B ${of("B").filter(good).length}`); for (const r of here) if (!good(r)) console.log(`   left out: ${r.as} ${r.go} ${r.failed ?? "not finished"}`);
  const pairs = of("A").map((a) => [a, of("B").find((b) => b.go === a.go)]).filter(([a, b]) => b !== undefined && good(a) && good(b));
  for (const [k, said] of [["words", "the words"], ["page", "can be used"], ["hall", "the photograph"]]) { const a = pairs.map(([x]) => x.seen[k]), b = pairs.map(([, x]) => x.seen[k]), d = a.map((x, i) => b[i] - x);
    console.log(`   ${said.padEnd(14)} | today ${mid(a)} [${a.join(" ")}] | the change ${mid(b)} [${b.join(" ")}] | less: middle ${mid(d)} ms = ${(mid(d) / mid(a) * 100).toFixed(1)} %, later in ${d.filter((x) => x > 0).length} of ${d.length} [${d.join(" ")}]`); }
  for (const as of ["A", "B"]) { const l = of(as).filter(good).map(lastOf); console.log(`   ${as} last byte: sheet ${mid(l.map((x) => x.sheet))}, app ${mid(l.map((x) => x.app))}, page's own ${mid(l.map((x) => x.page))} [${l.map((x) => x.page).join(" ")}], photograph ${mid(l.map((x) => x.photo))} | asked sheet/app/page/photograph, one visit: ${l[0]?.asked} | photograph's kB there when app and page were whole: ${l.map((x) => x.ahead).join(" ")} | not kept at the edge: ${l.map((x) => x.missed).join(" ")}`); }
  const whole = of("C").filter(good); if (whole.length > 0) for (const other of ["A", "B"]) for (const k of ["words", "page", "hall"]) { const d = whole.map((c) => [of(other).find((x) => x.go === c.go), c]).filter(([x]) => x !== undefined && good(x)).map(([x, c]) => c.seen[k] - x.seen[k]); console.log(`   the whole change (C) less ${other}, ${k}: middle ${mid(d)} ms [${d.join(" ")}]`); }
  const doc = pairs[0]?.[0].document; if (doc !== undefined) console.log(`   B's document is ${((doc.B - doc.A) / 1000).toFixed(1)} kB longer, compressed: ${((doc.B - doc.A) * 8 / MBIT[line] / 1000).toFixed(1)} ms on this line, not in the times above | without a partner: ${doc.alone.join(" ") || "none"} of ${doc.files}`);
}
