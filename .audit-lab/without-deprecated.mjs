// A lockfile without its `deprecated:` notes, which the registry can change at any time after the lockfile was
// written (a note can run over several lines, as a block or a quoted string). Writes the rest to stdout, and
// every line it leaves out to stderr, after the label given.
//   node .audit-lab/without-deprecated.mjs <lockfile> <label>
import { readFileSync } from "node:fs";

const [file, label] = process.argv.slice(2);
const lines = readFileSync(file, "utf8").split("\n");
const kept = [];
const left = [];
const indentOf = (line) => line.length - line.trimStart().length;
for (let at = 0; at < lines.length; at += 1) {
  const line = lines[at];
  if (!/^\s+deprecated:/u.test(line)) {
    kept.push(line);
    continue;
  }
  left.push(line);
  const indent = indentOf(line);
  // Its continuation lines are indented deeper than the key (a block scalar, or a long quoted note).
  while (at + 1 < lines.length && lines[at + 1].trim() !== "" && indentOf(lines[at + 1]) > indent) {
    at += 1;
    left.push(lines[at]);
  }
}
process.stdout.write(kept.join("\n"));
for (const line of left) process.stderr.write(`${label} left out: ${line}\n`);
