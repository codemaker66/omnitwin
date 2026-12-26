// names.mjs <label> <dist> <its stats> [<later dist> <its stats>]: every script's mark is its own and alike in the two places the
// reporter reads; and, against the next release: how many files have a new name, how many of those changed in nothing but the
// names of the files they open, and that no file kept its name with other contents (a browser would go on using the old one).
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import zlib from "node:zlib";
const [label, first, firstStats, next, nextStats] = process.argv.slice(2); let bad = 0;
const say = (t) => console.log(`LAB ${label} ${t}`);
const list = (dist) => new Map(readdirSync(join(dist, "assets")).filter((f) => /\.(js|css)$/.test(f)).map((f) => [f, readFileSync(join(dist, "assets", f), "utf8")]));
const kib = (texts) => Math.round(texts.reduce((t, b) => t + zlib.brotliCompressSync(Buffer.from(b), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }).length, 0) / 1024);
const BROWSER = /\._sentryDebugIds\[[\w$]+\]="([^"]+)"/u; const UPLOAD = /sentry-dbid-([0-9a-fA-F]{8}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{12})/u;
function marks(dist, stats) {
  const chunks = JSON.parse(readFileSync(stats, "utf8")).map((c) => c.file.replace(/^assets\//, "")); const files = list(dist); const seen = new Map(); let unlike = 0, none = 0;
  for (const f of chunks) { const code = files.get(f); if (code === undefined) continue; const a = BROWSER.exec(code)?.[1], b = UPLOAD.exec(code)?.[1]; if (b === undefined) { none += 1; continue; } if (a !== b) unlike += 1; seen.set(b, [...(seen.get(b) ?? []), f]); }
  const shared = [...seen.values()].filter((l) => l.length > 1);
  say(`marks: ${seen.size} different, ${none} scripts without one, ${unlike} not alike in both places, ${shared.length} shared by two or more scripts (${shared.flat().slice(0, 12).join(", ")})`);
  return unlike + shared.length;
}
if (!label.includes("no-marks")) { const n = marks(first, firstStats); if (n > 0 && label.includes("steady")) bad = 1; }
if (next !== undefined) {
  const a = list(first), b = list(next); const read = (f) => JSON.parse(readFileSync(f, "utf8"));
  const other = [...b].filter(([f, t]) => a.has(f) && a.get(f) !== t).map(([f]) => f);
  say(`the same name with other contents: ${other.length} (${other.slice(0, 5).join(", ")})`); if (other.length > 0) bad = 1;
  // Which older script a new one was: the one that holds the same first module of its own.
  const key = (c) => c.facade ?? c.modules[0]?.[0] ?? c.name; const old = new Map(read(firstStats).map((c) => [`${c.name} ${key(c)}`, c.file.replace(/^assets\//, "")]));
  // The code as it was before the marks and before it was made small (vite.lab.config.ts): a mark also moves the letters the minifier picks.
  const written = new Map([...read(firstStats), ...read(nextStats)].map((c) => [c.file.replace(/^assets\//, ""), c.written]));
  const fresh = [...b.keys()].filter((f) => !a.has(f)); const groups = { "with other code": [], "that only name a file with a new name": [], "with nothing of its own changed": [], "new in the app": [], "styles": [] };
  const nowNamed = new Map(read(nextStats).map((c) => [c.file.replace(/^assets\//, ""), `${c.name} ${key(c)}`]));
  for (const f of fresh) {
    if (f.endsWith(".css")) { groups.styles.push(f); continue; }
    const was = old.get(nowNamed.get(f)); if (was === undefined) { groups["new in the app"].push(f); continue; }
    const x = a.get(was), y = b.get(f); const names = (t) => [...t.matchAll(/[\w.@~-]+-[\w-]{8}\.(?:js|css)/g)].map((m) => m[0]).join(" ");
    groups[written.get(was) === undefined || written.get(was) !== written.get(f) ? "with other code" : names(x) !== names(y) ? "that only name a file with a new name" : "with nothing of its own changed"].push(f);
  }
  say(`${fresh.length} of ${b.size} files have a new name, ${kib(fresh.map((f) => b.get(f)))} KiB: ${Object.entries(groups).map(([g, l]) => `${l.length} ${g} (${kib(l.map((f) => b.get(f)))} KiB)`).join("; ")}`);
  for (const [g, l] of Object.entries(groups)) if (l.length > 0) say(`  ${g}: ${l.slice(0, 14).join(", ")}${l.length > 14 ? " ..." : ""}`);
}
process.exit(bad);
