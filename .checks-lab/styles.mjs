// styles.mjs <dist before> <stats before> <dist after> <stats after>: for every page the entry can open, the project's own style
// sheets in the order in which the document gets them, before and after. The same sheets in another order would change a page's look.
import { readFileSync } from "node:fs";
import { join } from "node:path";
const [distA, statsA, distB, statsB] = process.argv.slice(2);
function pages(dist, statsFile) {
  const chunks = JSON.parse(readFileSync(statsFile, "utf8")); const byFile = new Map(chunks.map((c) => [c.file, c]));
  // A style file holds the sheets of the script it belongs to, in the order of its modules.
  const sheets = new Map(); for (const c of chunks) for (const f of c.css) { const own = c.modules.map(([id]) => id).filter((id) => /\.css(\?|$)/.test(id)); if (own.length > 0 || !sheets.has(f)) sheets.set(f, own); }
  const html = readFileSync(join(dist, "index.html"), "utf8"); const first = [...html.matchAll(/<link rel="stylesheet"[^>]*href="\/([^"]+\.css)"/g)].map((m) => m[1]);
  const entry = html.match(/<script type="module"[^>]*src="\/([^"]+\.js)"/)[1]; const code = readFileSync(join(dist, entry), "utf8");
  const list = code.match(/__vite__mapDeps=\(i,m=__vite__mapDeps,d=\(m\.f\|\|\(m\.f=(\[[^\]]*\])/); const deps = list ? JSON.parse(list[1].replace(/'/g, '"')) : [];
  const out = new Map();
  for (const m of code.matchAll(/import\("\.\/([\w.@~-]+\.js)"\)(?:[^_]{0,40}__vite__mapDeps\(\[([\d,]*)\]\))?/g)) {
    const page = byFile.get(`assets/${m[1]}`); const css = (m[2] ?? "").split(",").filter(Boolean).map((i) => deps[Number(i)].replace(/^\//, "")).filter((f) => f.endsWith(".css"));
    out.set(page?.facade ?? page?.name ?? m[1], [...new Set([...first, ...css])].flatMap((f) => sheets.get(f) ?? [`? ${f}`]));
  }
  return out;
}
const a = pages(distA, statsA), b = pages(distB, statsB); let bad = 0, same = 0;
const short = (l) => l.map((id) => id.split("/").pop());
for (const [page, was] of a) {
  const now = b.get(page); if (now === undefined) { console.log(`LAB styles ${page}: opened by the entry before only`); continue; }
  const both = was.filter((s) => now.includes(s)); const again = now.filter((s) => was.includes(s)); const alike = both.join() === again.join();
  const more = now.filter((s) => !was.includes(s)), fewer = was.filter((s) => !now.includes(s));
  if (alike) same += 1; else { bad = 1; const i = both.findIndex((s, n) => s !== again[n]); console.log(`LAB styles ${page}: ANOTHER ORDER from sheet ${i + 1}: ${short(both).slice(i, i + 6).join(" ")} | now ${short(again).slice(i, i + 6).join(" ")}`); }
  console.log(`LAB styles in the page's order, ${page.replace(/^.*src\//, "")}: ${now.length} sheets, ${alike ? "the same order" : "ANOTHER ORDER"}${more.length + fewer.length > 0 ? `, more: ${short(more).join(" ") || "none"}, fewer: ${short(fewer).join(" ") || "none"}` : ""}`);
}
console.log(`LAB styles: ${same} of ${a.size} pages have their sheets in the same order`); process.exit(bad);
