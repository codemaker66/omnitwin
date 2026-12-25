// routes.mjs <label> <dist> [<later dist>...]: what a first visit to each page downloads, and what a returning visitor
// downloads again when the later build is the next release. Sizes: raw, gzip 9, brotli 5 (what the live host sends).
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import zlib from "node:zlib";
const [label, first, ...later] = process.argv.slice(2);
const sizes = new Map();
function size(dist, file) {
  const key = `${dist}/${file}`; const known = sizes.get(key); if (known) return known;
  const b = readFileSync(join(dist, "assets", file)); const text = /\.(js|css|svg|json)$/.test(file);
  const s = [b.length, text ? zlib.gzipSync(b, { level: 9 }).length : b.length, text ? zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }).length : b.length];
  sizes.set(key, s); return s;
}
const kib = (dist, files) => files.reduce((t, f) => { const s = size(dist, f); return t.map((v, i) => v + s[i]); }, [0, 0, 0]).map((n) => Math.round(n / 1024));
function pages(dist) {
  const read = (f) => readFileSync(join(dist, "assets", f), "utf8");
  const statics = (t) => [...t.matchAll(/(?:import|from)\s*["']\.\/([\w.@~-]+\.js)["']/g)].map((m) => m[1]);
  const html = readFileSync(join(dist, "index.html"), "utf8");
  const named = [...html.matchAll(/(?:src|href)="\/assets\/([^"]+\.(?:js|css))"/g)].map((m) => m[1]);
  const entry = html.match(/<script type="module"[^>]*src="\/assets\/([^"]+\.js)"/)[1]; const code = read(entry);
  const list = code.match(/__vite__mapDeps=\(i,m=__vite__mapDeps,d=\(m\.f\|\|\(m\.f=(\[[^\]]*\])/); const deps = list ? JSON.parse(list[1].replace(/'/g, '"')) : [];
  const onDemand = [...code.matchAll(/import\("\.\/([\w.@~-]+\.js)"\)(?:\)?,__vite__mapDeps\(\[([\d,]*)\]\))?/g)]
    .map((m) => ({ file: m[1], deps: (m[2] ?? "").split(",").filter(Boolean).map((i) => deps[Number(i)].replace(/^\/?assets\//, "")) }));
  const closure = (files) => { const seen = new Set(); const queue = [...files]; while (queue.length) { const f = queue.pop(); if (seen.has(f)) continue; seen.add(f); if (f.endsWith(".js")) queue.push(...statics(read(f))); } return seen; };
  const base = closure([entry, ...named]); const out = { entry: [...base] };
  const PAGES = { landing: ["RoomsHomePage-"], plan: ["EditorPage-"], dashboard: ["DashboardPage-", "DashboardLayout-"], hallkeeper: ["HallkeeperPage-"] };
  for (const [page, names] of Object.entries(PAGES)) {
    const found = names.flatMap((n) => { const hit = onDemand.filter((d) => d.file.startsWith(n)); if (hit.length === 0) console.log(`LAB ${label} no chunk ${n} named by the entry`); return hit; });
    out[page] = [...new Set([...base, ...closure(found.flatMap((d) => [d.file, ...d.deps]))])];
  }
  return out;
}
const a = pages(first); const files = (dist) => readdirSync(join(dist, "assets")).filter((f) => /\.(js|css)$/.test(f));
const result = { label, first: {}, again: {}, files: {} };
for (const [page, list] of Object.entries(a)) { result.first[page] = { files: list.length, kib: kib(first, list) }; result.files[page] = Object.fromEntries(list.map((f) => [f, size(first, f)])); console.log(`LAB ${label} first visit ${page}: ${list.length} files, ${kib(first, list).join(" / ")} KiB raw / gzip / brotli`); }
console.log(`LAB ${label} whole app: ${files(first).filter((f) => f.endsWith(".js")).length} scripts, ${kib(first, files(first)).join(" / ")} KiB`);
for (const next of later) {
  if (!existsSync(next)) { console.log(`LAB ${label} missing ${next}`); continue; }
  const had = new Set(files(first)); const b = pages(next); const all = files(next).filter((f) => !had.has(f)); const name = next.split(/[\\/]/).pop();
  console.log(`LAB ${label} -> ${name}: ${all.length} of ${files(next).length} files renamed, ${kib(next, all).join(" / ")} KiB`); result.again[name] = { all: { files: all, kib: kib(next, all) } };
  for (const [page, list] of Object.entries(b)) { const fresh = list.filter((f) => !had.has(f)); result.again[name][page] = { files: fresh, kib: kib(next, fresh) }; console.log(`LAB ${label} -> ${name}, back on ${page}: ${fresh.length} files, ${kib(next, fresh).join(" / ")} KiB (${fresh.slice(0, 5).join(", ")}${fresh.length > 5 ? " ..." : ""})`); }
}
writeFileSync(join(process.env.LAB_DIR, `routes-${label}.json`), JSON.stringify(result, null, 1));
