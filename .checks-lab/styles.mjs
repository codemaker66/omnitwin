// styles.mjs <dist before> <stats before> <dist after> <stats after>: for every page the entry can open, the project's own style
// sheets in the order in which the document gets them, before and after. The same sheets in another order could change a page's look,
// so every pair of sheets that changed places is wrong, but for the one below; and that one must be there, or it is named for nothing.
import { readFileSync } from "node:fs";
import { join } from "node:path";
// RouteArrival.css left the entry's file for the one that the pages share, which the page links first. cascade.mjs shows from the
// rules of the two why their order decides nothing.
const WANTED = "site-slim.css then RouteArrival.css";
const [distA, statsA, distB, statsB] = process.argv.slice(2); const short = (id) => id.split("/").pop();
function pages(dist, statsFile) {
  const chunks = JSON.parse(readFileSync(statsFile, "utf8")); const byFile = new Map(chunks.map((c) => [c.file, c]));
  // A style file holds the sheets of the script it belongs to, in the order of its modules. Not in it: the page's own <style> sheets,
  // which Vite puts back where they stood, a sheet that is opened by its address, and one that is taken as text (each has a "?").
  const sheets = new Map(); for (const c of chunks) for (const f of c.css) { const own = c.modules.map(([id]) => id).filter((id) => id.endsWith(".css") && !id.includes("?")); if (own.length > 0 || !sheets.has(f)) sheets.set(f, own); }
  // The page's head as a browser reads it. A page's own files are added at its end; what stands in the body comes after them.
  const html = readFileSync(join(dist, "index.html"), "utf8").replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>/g, (t) => (t.startsWith("<script type=\"module\"") ? t : "")); let n = 0;
  const parts = html.split("</head>").map((part) => [...part.matchAll(/<style\b|<link rel="stylesheet"[^>]*href="\/([^"]+\.css)"/g)].map((m) => m[1] ?? `the page's own <style> ${n += 1}`));
  const entry = html.match(/<script type="module"[^>]*src="\/([^"]+\.js)"/)[1]; const code = readFileSync(join(dist, entry), "utf8");
  const list = code.match(/__vite__mapDeps=\(i,m=__vite__mapDeps,d=\(m\.f\|\|\(m\.f=(\[[^\]]*\])/); const deps = list ? JSON.parse(list[1].replace(/'/g, '"')) : [];
  const out = new Map(); const named = (f) => (f.startsWith("the page's") ? [f] : sheets.get(f) ?? [`? ${f}`]);
  for (const m of code.matchAll(/import\("\.\/([\w.@~-]+\.js)"\)(?:[^_]{0,40}__vite__mapDeps\(\[([\d,]*)\]\))?/g)) {
    const page = byFile.get(`assets/${m[1]}`); const css = (m[2] ?? "").split(",").filter(Boolean).map((i) => deps[Number(i)].replace(/^\//, "")).filter((f) => f.endsWith(".css"));
    out.set(page?.facade ?? page?.name ?? m[1], [...new Set([...parts[0], ...css, ...(parts[1] ?? [])])].flatMap(named));
  }
  return { out, first: parts.flat().flatMap(named) };
}
const a = pages(distA, statsA), b = pages(distB, statsB); let bad = 0, same = 0, seen = 0, both = 0;
console.log(`LAB styles the page itself opens, before: ${a.first.map(short).join(" | ")}`); console.log(`LAB styles the page itself opens, after: ${b.first.map(short).join(" | ")}`);
for (const [page, was] of a.out) {
  const now = b.out.get(page); if (now === undefined) { console.log(`LAB styles ${page}: opened by the entry before only`); continue; } both += 1;
  const kept = was.filter((s) => now.includes(s)); const at = new Map(now.map((s, i) => [s, i])); const moved = [];
  for (let i = 0; i < kept.length; i += 1) for (let j = i + 1; j < kept.length; j += 1) if (at.get(kept[i]) > at.get(kept[j])) moved.push(`${short(kept[i])} then ${short(kept[j])}`);
  const other = moved.filter((m) => m !== WANTED); if (moved.includes(WANTED)) seen += 1; if (other.length > 0) bad = 1; else same += 1;
  const more = now.filter((s) => !was.includes(s)), fewer = was.filter((s) => !now.includes(s));
  console.log(`LAB styles in the page's order, ${page.replace(/^.*src\//, "")}: ${now.length} sheets, ${other.length > 0 ? `ANOTHER ORDER, turned round: ${other.slice(0, 6).join("; ")}` : moved.length > 0 ? "the same order but for the one move named" : "the same order"}${more.length + fewer.length > 0 ? `, more: ${more.map(short).join(" ") || "none"}, fewer: ${fewer.map(short).join(" ") || "none"}` : ""}`);
}
if (seen === 0) { bad = 1; console.log(`LAB styles: the one move named (${WANTED}) is on no page`); }
if (both === 0) { bad = 1; console.log("LAB styles: no page was read twice"); }
console.log(`LAB styles: ${same} of ${both} pages have their sheets in the same order, ${seen} of them but for the one move named (${WANTED})`); process.exit(bad);
