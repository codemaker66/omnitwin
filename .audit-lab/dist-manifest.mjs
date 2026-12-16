// Every file under a built dist: its SHA-256, its size and its path, one per line, sorted by path.
//   node .audit-lab/dist-manifest.mjs <dist dir>
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const root = process.argv[2];
const files = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else files.push(path.relative(root, full).split(path.sep).join("/"));
  }
})(root);
files.sort();
for (const file of files) {
  const bytes = fs.readFileSync(path.join(root, file));
  process.stdout.write(`${createHash("sha256").update(bytes).digest("hex")}  ${String(bytes.length)}  ${file}\n`);
}
