// Compares the web app as built from the code before this change with the web app as built from the change.
//   node compare-builds.mjs <folder with before, before-maps, change, change-again, change-maps> <file for the summary>
// 1. The change built twice must give the same files, byte for byte, or a difference says nothing.
// 2. The list and the sizes of the files, before and after. A built file's name carries a hash of its content, and it
//    names other built files, so one changed file renames every file that loads it. Files are therefore also compared
//    with the hash taken out of every name: what is then the same differs only in the names it points to.
// 3. The source files that are in the site, as the source maps name them, before and after.
// Ends 1 when the same code does not build to the same files, or when a source file is in the site that was not before.
// Everything else is printed to be read: this file does not decide whether a difference is right.
import { createHash } from "node:crypto";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { basename, extname, join, posix } from "node:path";

const [builds, summary] = process.argv.slice(2);
const print = (line) => { console.log(line); };
const say = (line) => { print(line); appendFileSync(summary, `  ${line}\n`); };
const HASH = /-[A-Za-z0-9_-]{8}\.(?=(?:js|mjs|css|wasm|json|svg|png|jpe?g|webp|avif|woff2?|ttf|glb|gltf|bin|ktx2|mp3|mp4|txt|html)\b)/g;
const stem = (text) => text.replace(HASH, "-~.");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const TEXT = new Set([".js", ".mjs", ".css", ".html", ".json", ".svg", ".txt", ".xml", ".webmanifest"]);
const size = (n) => n.toLocaleString("en-GB");

/** Every file of a built site: path, size, digest, and the digest with the hash taken out of every name in it. */
function site(name) {
  const root = join(builds, name);
  const files = new Map();
  const walk = (folder, at) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = at === "" ? entry.name : `${at}/${entry.name}`;
      if (entry.isDirectory()) { walk(join(folder, entry.name), path); continue; }
      const bytes = readFileSync(join(folder, entry.name));
      const sha = digest(bytes);
      files.set(path, { path, size: bytes.length, sha, plain: TEXT.has(extname(path)) ? digest(stem(bytes.toString("utf8"))) : sha });
    }
  };
  walk(root, "");
  return files;
}
const total = (files, kind) => [...files.values()].filter((one) => kind === undefined || extname(one.path) === kind).reduce((sum, one) => sum + one.size, 0);
const text = (name, path) => readFileSync(join(builds, name, path), "utf8");

let bad = false;
const before = site("before");
const change = site("change");
const again = site("change-again");

const unlike = [...new Set([...change.keys(), ...again.keys()])].filter((path) => change.get(path)?.sha !== again.get(path)?.sha);
if (unlike.length > 0) { bad = true; for (const path of unlike.slice(0, 20)) print(`not the same in the second build: ${path}`); }
say(unlike.length === 0 ? `the change built twice: the same ${String(change.size)} files, byte for byte` : `the change built twice: ${String(unlike.length)} files DIFFER, so the comparison below says nothing`);

say(`before: ${size(before.size)} files, ${size(total(before))} bytes; scripts ${size(total(before, ".js"))}, styles ${size(total(before, ".css"))}`);
say(`after:  ${size(change.size)} files, ${size(total(change))} bytes; scripts ${size(total(change, ".js"))}, styles ${size(total(change, ".css"))}`);

// Pair the files: the same path and bytes, then the same content under another hashed name, then the same name without its hash.
const left = [...before.values()].filter((one) => change.get(one.path)?.sha !== one.sha);
const right = [...change.values()].filter((one) => before.get(one.path)?.sha !== one.sha);
const same = before.size - left.length;
const take = (one, test) => { const at = right.findIndex((other) => stem(other.path) === stem(one.path) && test(other)); return at < 0 ? undefined : right.splice(at, 1)[0]; };
const renamed = [];
const rest = [];
for (const one of left) { const other = take(one, (candidate) => candidate.plain === one.plain); if (other === undefined) rest.push(one); else renamed.push([one, other]); }
const changed = [];
const gone = [];
for (const one of rest) {
  const near = right.filter((other) => stem(other.path) === stem(one.path)).sort((a, b) => Math.abs(a.size - one.size) - Math.abs(b.size - one.size))[0];
  if (near === undefined) { gone.push(one); continue; }
  right.splice(right.indexOf(near), 1);
  changed.push([one, near]);
}
say(`files: ${size(same)} the same; ${String(renamed.length)} differ only in the names of files they load; ${String(changed.length)} changed; ${String(gone.length)} gone; ${String(right.length)} new`);
for (const one of gone) say(`gone: ${one.path}, ${size(one.size)} bytes`);
for (const one of right) say(`new: ${one.path}, ${size(one.size)} bytes`);
const byWeight = [...changed].sort((a, b) => Math.abs(b[1].size - b[0].size) - Math.abs(a[1].size - a[0].size));
byWeight.forEach(([one, other], at) => { (at < 12 ? say : print)(`changed: ${stem(one.path)}, ${size(one.size)} to ${size(other.size)} bytes (${other.size > one.size ? "+" : ""}${size(other.size - one.size)})`); });
if (byWeight.length > 12) say(`and ${String(byWeight.length - 12)} more changed files, in this step's log`);

/** The source files a built site's scripts are made of, as their source maps name them. */
function sources(name) {
  const found = new Set();
  for (const file of site(name).values()) {
    if (!file.path.endsWith(".js.map")) continue;
    for (const source of JSON.parse(text(name, file.path)).sources ?? []) {
      if (source === null) continue;
      found.add(posix.normalize(posix.join("dist", posix.dirname(file.path), source)).replace(/^.*node_modules\/(?=[^.])/u, "node_modules/"));
    }
  }
  return found;
}
const had = sources("before-maps");
const has = sources("change-maps");
const left2 = [...had].filter((path) => !has.has(path)).sort();
const came = [...has].filter((path) => !had.has(path)).sort();
if (had.size === 0 || has.size === 0) { bad = true; say("no source maps were found, so the source files in the site are NOT known"); }
if (came.length > 0) bad = true;
say(`source files in the site: ${size(had.size)} before, ${size(has.size)} after; ${String(left2.length)} gone, ${String(came.length)} new`);
for (const path of left2) say(`no longer in the site: ${path}`);
for (const path of came) say(`IN THE SITE AND NOT BEFORE: ${path}`);

// What the changed files say, for the reader: quoted words of a script and selectors of a stylesheet found on one side only.
const quoted = (code) => new Set(code.match(/"(?:[^"\\\n]|\\.){6,160}"|'(?:[^'\\\n]|\\.){6,160}'|`(?:[^`\\]|\\.){6,160}`/g) ?? []);
const selectors = (css) => new Set((css.match(/[^{}]+\{/g) ?? []).map((one) => one.trim()));
for (const [one, other] of byWeight) {
  const kind = extname(one.path);
  if (kind !== ".js" && kind !== ".css") continue;
  const read = kind === ".css" ? selectors : quoted;
  const was = read(stem(text("before", one.path)));
  const is = read(stem(text("change", other.path)));
  const out = [...was].filter((words) => !is.has(words));
  const into = [...is].filter((words) => !was.has(words));
  print(`== ${basename(stem(one.path))}: ${String(out.length)} ${kind === ".css" ? "selectors" : "quoted words"} only before, ${String(into.length)} only after`);
  for (const words of out.slice(0, 80)) print(`   only before: ${words.slice(0, 160)}`);
  for (const words of into.slice(0, 80)) print(`   only after: ${words.slice(0, 160)}`);
}
process.exit(bad ? 1 : 0);
