// Compare two built dists file by file (name and SHA-256), then explain any difference.
//   node .audit-lab/dist-compare.mjs <name before> <name after>
// Exit 0: every file is the same, name and bytes. Exit 1: something differs; the report says what.
// A file whose bytes differ is then read with every hashed file name in it (and in its own name) put back to its stem:
// if that makes it equal to a file on the other side, it differs only because a file it names was renamed. What is left
// changed in content, and for each such file the report lists the quoted strings found on one side only.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const [before, after] = process.argv.slice(2);
const out = process.env.LAB_OUT;
const store = path.join(process.env.RUNNER_TEMP ?? "/tmp", "lab-dist");
const lines = [];
const say = (text) => { lines.push(text); console.log(text); };

function manifest(name) {
  const map = new Map();
  for (const line of fs.readFileSync(path.join(out, "dist", `${name}.sha256`), "utf8").split("\n")) {
    if (line === "") continue;
    const [hash, size, file] = line.split("  ");
    map.set(file, { hash, size: Number(size) });
  }
  return map;
}

const a = manifest(before);
const b = manifest(after);
const onlyA = [...a.keys()].filter((f) => !b.has(f));
const onlyB = [...b.keys()].filter((f) => !a.has(f));
const changed = [...a.keys()].filter((f) => b.has(f) && a.get(f).hash !== b.get(f).hash);
const same = [...a.keys()].filter((f) => b.has(f) && a.get(f).hash === b.get(f).hash);
say(`${before}: ${String(a.size)} files; ${after}: ${String(b.size)} files`);
say(`same name and bytes: ${String(same.length)}; only in ${before}: ${String(onlyA.length)}; only in ${after}: ${String(onlyB.length)}; same name, other bytes: ${String(changed.length)}`);

if (onlyA.length + onlyB.length + changed.length === 0) {
  say("IDENTICAL: every file has the same name and the same SHA-256.");
  fs.writeFileSync(path.join(out, "dist", `compare-${before}-${after}.txt`), `${lines.join("\n")}\n`);
  process.exit(0);
}

const HASHED = /([A-Za-z0-9_$.-]+?)-[A-Za-z0-9_-]{8}(\.(?:js|mjs|css|wasm|json|svg|png|jpe?g|webp|avif|woff2?|ttf|glb|gltf|bin|ktx2|mp3|mp4|txt|html))/g;
const TEXT = /\.(?:js|mjs|css|html|json|svg|txt|xml|webmanifest|map)$/;
const stem = (text) => text.replace(HASHED, "$1-~$2");
function normal(name, file) {
  const full = path.join(store, name, file);
  if (!TEXT.test(file)) return createHash("sha256").update(fs.readFileSync(full)).digest("hex");
  return createHash("sha256").update(stem(fs.readFileSync(full, "utf8"))).digest("hex");
}
function group(name, files) {
  const map = new Map();
  for (const file of files) {
    const key = stem(file);
    const list = map.get(key) ?? [];
    list.push({ file, norm: normal(name, file) });
    map.set(key, list);
  }
  return map;
}
const left = group(before, [...onlyA, ...changed]);
const right = group(after, [...onlyB, ...changed]);
const renamedOnly = [];
const contentChanged = [];
const goneFiles = [];
const newFiles = [];
for (const key of new Set([...left.keys(), ...right.keys()])) {
  const l = [...(left.get(key) ?? [])];
  const r = [...(right.get(key) ?? [])];
  for (let i = l.length - 1; i >= 0; i--) {
    const j = r.findIndex((x) => x.norm === l[i].norm);
    if (j >= 0) { renamedOnly.push(`${l[i].file} -> ${r[j].file}`); l.splice(i, 1); r.splice(j, 1); }
  }
  while (l.length > 0 && r.length > 0) contentChanged.push([l.shift().file, r.shift().file]);
  for (const x of l) goneFiles.push(x.file);
  for (const x of r) newFiles.push(x.file);
}
say(`differ only in the names of files they point to (or their own hashed name): ${String(renamedOnly.length)}`);
for (const x of renamedOnly.sort()) say(`  ${x}`);
say(`changed in content: ${String(contentChanged.length)}; gone: ${String(goneFiles.length)}; new: ${String(newFiles.length)}`);
for (const x of goneFiles) say(`  gone: ${x}`);
for (const x of newFiles) say(`  new: ${x}`);

const MARKERS = ["planner-spatial-hud", "Layout summary", "planner-capacity", "planner-layout-grade", "Estimate at generic spacing"];
const strings = (text) => new Set(text.match(/"(?:[^"\\\n]|\\.){6,160}"|'(?:[^'\\\n]|\\.){6,160}'|`(?:[^`\\]|\\.){6,160}`/g) ?? []);
for (const [fa, fb] of contentChanged) {
  const ta = fs.readFileSync(path.join(store, before, fa), "utf8");
  const tb = fs.readFileSync(path.join(store, after, fb), "utf8");
  say(`  changed: ${fa} (${String(ta.length)} bytes) -> ${fb} (${String(tb.length)} bytes)`);
  for (const m of MARKERS) {
    const ca = ta.split(m).length - 1;
    const cb = tb.split(m).length - 1;
    if (ca + cb > 0) say(`    "${m}": ${String(ca)} before, ${String(cb)} after`);
  }
  if (/\.css$/.test(fa)) {
    const sel = (t) => new Set((stem(t).match(/[^{}]+\{/g) ?? []).map((s) => s.trim()));
    const sa = sel(ta); const sb = sel(tb);
    const gone = [...sa].filter((s) => !sb.has(s)); const added = [...sb].filter((s) => !sa.has(s));
    say(`    rules only before: ${String(gone.length)} (${String(gone.filter((s) => s.includes("planner-spatial-hud")).length)} of them name planner-spatial-hud); only after: ${String(added.length)}`);
    for (const s of gone.filter((x) => !x.includes("planner-spatial-hud")).slice(0, 20)) say(`      only before: ${s.slice(0, 200)}`);
    for (const s of added.slice(0, 20)) say(`      only after: ${s.slice(0, 200)}`);
  } else {
    const sa = strings(stem(ta)); const sb = strings(stem(tb));
    const gone = [...sa].filter((s) => !sb.has(s)); const added = [...sb].filter((s) => !sa.has(s));
    say(`    quoted strings only before: ${String(gone.length)}; only after: ${String(added.length)}`);
    for (const s of gone.slice(0, 60)) say(`      only before: ${s.slice(0, 160)}`);
    for (const s of added.slice(0, 60)) say(`      only after: ${s.slice(0, 160)}`);
  }
}
fs.writeFileSync(path.join(out, "dist", `compare-${before}-${after}.txt`), `${lines.join("\n")}\n`);
process.exit(1);
