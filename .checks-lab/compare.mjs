// node compare.mjs <build A> <build B> [same]: which files of two builds of the site differ, once the hashes that the
// bundler puts into their names are taken out. With "same" any difference is a failure, the hashes included.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
const [a, b, same] = process.argv.slice(2);
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const text = /\.(?:js|css|html|json|map|txt|webmanifest|svg|xml)$/u;
const plain = (s) => s.replace(/([A-Za-z0-9_.-]+)-[A-Za-z0-9_-]{8}\.(js|css|js\.map)/gu, "$1.$2");
const read = (dir) => {
  const files = new Map();
  for (const path of walk(dir)) {
    const name = relative(dir, path).replaceAll("\\", "/");
    const raw = readFileSync(path);
    const key = same === "same" ? name : plain(name);
    const body = same === "same" || !text.test(name) ? raw.toString("latin1") : plain(raw.toString("utf8"));
    files.set(key, [...(files.get(key) ?? []), { body, size: statSync(path).size }].sort((x, y) => (x.body < y.body ? -1 : 1)));
  }
  return files;
};
const A = read(a);
const B = read(b);
let differ = 0;
const total = (m) => [...m.values()].flat().reduce((n, f) => n + f.size, 0);
for (const key of [...new Set([...A.keys(), ...B.keys()])].sort()) {
  const x = A.get(key) ?? [];
  const y = B.get(key) ?? [];
  if (x.length === y.length && x.every((f, i) => f.body === y[i].body)) continue;
  differ += 1;
  console.log(`differs: ${key} (${String(x.reduce((n, f) => n + f.size, 0))} -> ${String(y.reduce((n, f) => n + f.size, 0))} bytes)`);
}
console.log(`${String([...A.values()].flat().length)} files and ${String([...B.values()].flat().length)}; ${String(total(A))} and ${String(total(B))} bytes; ${String(differ)} differ`);
if (same === "same" && differ > 0) process.exit(1);
