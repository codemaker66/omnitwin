// The browser suite's own listing on this candidate, read against the reviewed inventory: the listing's
// sha256, every reviewed case still listed under its own identity, and the one case added here listed
// under the identity it is to be admitted with. Exits 1 on any difference.
//   node .audit-lab/inventory-check.mjs <listing.json>
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const [listingFile] = process.argv.slice(2);
const bytes = readFileSync(listingFile);
const text = bytes.toString("utf8");
const report = JSON.parse(text.slice(text.indexOf("{")));
console.log(`listing sha256 ${createHash("sha256").update(bytes).digest("hex")} (${bytes.length} bytes)`);

const rows = [];
function walk(suites, ancestors) {
  for (const suite of suites ?? []) {
    const suitePath = [...ancestors, suite.title];
    for (const spec of suite.specs ?? []) rows.push({ id: spec.id, file: spec.file, title: spec.title, suitePath });
    walk(suite.suites, suitePath);
  }
}
walk(report.suites, []);

const baseline = JSON.parse(readFileSync(".github/gpu/browser-baseline.json", "utf8"));
const listed = new Map(rows.map((row) => [row.id, row]));
const expected = {
  id: "d2f56d7d370f0ba02e91-3c9be28a616d13bf022a",
  file: "editor.spec.ts",
  title: "a browser that refuses the site its storage opens the layout, and a drawing stays through the 2D plan and back",
  suitePath: ["editor.spec.ts", "Public Editor"],
};
let bad = 0;
for (const row of baseline.cases) {
  const found = listed.get(row.id);
  const same = found !== undefined && found.file === row.file && found.title === row.title
    && JSON.stringify(found.suitePath) === JSON.stringify(row.suitePath);
  if (!same) { bad += 1; console.log(`reviewed case not listed as reviewed: ${row.id} ${row.file} ${row.title}`); }
}
const known = new Set(baseline.cases.map((row) => row.id));
const added = rows.filter((row) => !known.has(row.id));
console.log(`listed ${rows.length}; reviewed ${baseline.cases.length}; not yet reviewed ${added.length}`);
for (const row of added) console.log(`not yet reviewed: ${row.id} | ${row.file} | ${JSON.stringify(row.suitePath)} | ${row.title}`);
if (added.length !== 1 || JSON.stringify(added[0]) !== JSON.stringify(expected)) {
  bad += 1;
  console.log(`the one case added here is not listed as ${JSON.stringify(expected)}`);
}
process.exit(bad === 0 ? 0 : 1);
