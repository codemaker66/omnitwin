// The browser suite's own listing on this candidate, read against the reviewed inventory before a case is
// admitted again under a new identity: the listing's sha256, each reviewed case no longer listed as reviewed,
// and each listed case not yet reviewed. Exits 0 when exactly one reviewed case is gone and exactly one case
// is not yet reviewed, both the storage-refused case; 1 otherwise.
//   node .audit-lab/listing-read.mjs <listing.json>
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

const TITLE = "a browser that refuses the site its storage opens the layout, and a drawing stays through the 2D plan and back";
const baseline = JSON.parse(readFileSync(".github/gpu/browser-baseline.json", "utf8"));
const listed = new Map(rows.map((row) => [row.id, row]));
const gone = baseline.cases.filter((row) => {
  const found = listed.get(row.id);
  return !(found !== undefined && found.file === row.file && found.title === row.title
    && JSON.stringify(found.suitePath) === JSON.stringify(row.suitePath));
});
const known = new Set(baseline.cases.map((row) => row.id));
const added = rows.filter((row) => !known.has(row.id));
console.log(`listed ${rows.length}; reviewed ${baseline.cases.length}; reviewed but not listed as reviewed ${gone.length}; not yet reviewed ${added.length}`);
for (const row of gone) console.log(`reviewed, not listed as reviewed: ${row.id} | ${row.file} | ${JSON.stringify(row.suitePath)} | ${row.title}`);
for (const row of added) console.log(`not yet reviewed: ${row.id} | ${row.file} | ${JSON.stringify(row.suitePath)} | ${row.title}`);
const ok = gone.length === 1 && added.length === 1 && gone[0].title === TITLE && added[0].title === TITLE;
process.exit(ok ? 0 : 1);
