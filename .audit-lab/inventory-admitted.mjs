// After the admission: the browser suite's own listing read against the reviewed inventory. Every reviewed case is
// listed under its own identity and no listed case is unreviewed; with --sha, the listing's sha256 must also be the
// one the last admission names. Exits 1 on any difference.
//   node .audit-lab/inventory-admitted.mjs <listing.json> [--sha]
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const [listingFile, flag] = process.argv.slice(2);
const bytes = readFileSync(listingFile);
const text = bytes.toString("utf8");
const report = JSON.parse(text.slice(text.indexOf("{")));
const sha = createHash("sha256").update(bytes).digest("hex");
const baseline = JSON.parse(readFileSync(".github/gpu/browser-baseline.json", "utf8"));
let bad = 0;
if (flag === "--sha") {
  const last = baseline.inventoryAdmissions.at(-1);
  console.log(`listing sha256 ${sha}; the last admission names ${last.inventorySha256}`);
  if (last.inventorySha256 !== sha) bad += 1;
} else {
  const rows = [];
  const walk = (suites, ancestors) => {
    for (const suite of suites ?? []) {
      const suitePath = [...ancestors, suite.title];
      for (const spec of suite.specs ?? []) rows.push({ id: spec.id, file: spec.file, title: spec.title, suitePath });
      walk(suite.suites, suitePath);
    }
  };
  walk(report.suites, []);
  const listed = new Map(rows.map((row) => [row.id, row]));
  for (const row of baseline.cases) {
    const found = listed.get(row.id);
    const same = found !== undefined && found.file === row.file && found.title === row.title
      && JSON.stringify(found.suitePath) === JSON.stringify(row.suitePath);
    if (!same) { bad += 1; console.log(`reviewed case not listed as reviewed: ${row.id} ${row.file} ${row.title}`); }
  }
  const known = new Set(baseline.cases.map((row) => row.id));
  const added = rows.filter((row) => !known.has(row.id));
  console.log(`listed ${rows.length}; reviewed ${baseline.cases.length}; not yet reviewed ${added.length}`);
  for (const row of added) console.log(`not yet reviewed: ${row.id} | ${row.file} | ${row.title}`);
  if (added.length !== 0 || rows.length !== baseline.cases.length) bad += 1;
}
process.exit(bad === 0 ? 0 : 1);
