// Audit lab: the same pages measured on the default branch's web sources ("before") and the candidate's
// ("after"), side by side. With the working directory at packages/web:
//   node compare.mjs <out>
// Writes <out>/compare.md (per rule and per page, before and after) and <out>/pixels.md (each screenshot
// pair compared pixel by pixel in Chromium), and prints one line a finding for the run's table.
import { createRequire } from "node:module";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const out = process.argv[2];
const require = createRequire(join(process.cwd(), "package.json"));
const { chromium } = require("@playwright/test");

const read = (label) => {
  const file = join(out, label, "results.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
};
const before = read("before");
const after = read("after");
const key = (r) => `${r.who} ${r.pageId} ${r.size}`;
const afterBy = new Map(after.map((r) => [key(r), r]));

// The measures each rule of the brief is judged by.
const MEASURES = [
  ["names drop their words (engine)", (r) => r.engine?.find((v) => v.id === "label-content-name-mismatch")?.nodes ?? 0],
  ["names drop their words (accessibility tree)", (r) => r.names?.notContained ?? 0],
  ["names not led by their words (accessibility tree)", (r) => r.names?.notFirst ?? 0],
  ["focused control covered", (r) => r.keyboard?.covered ?? 0],
  ["Diary panel button outside the window", (r) => (r.welcome?.open === true && r.welcome.buttonInWindow === false ? 1 : 0)],
  ["Diary panel button focused without a ring", (r) => (r.welcomeAfterTab?.open === true && r.welcomeAfterTab.buttonFocused && r.welcomeAfterTab.ring?.outline.startsWith("none") ? 1 : 0)],
  ["focus stops with no ring", (r) => r.keyboard?.noRing ?? 0],
  ["date or time field focused without a ring", (r) => r.keyboard?.dateTimeNoRing ?? 0],
  ["role radio focused without a ring", (r) => r.keyboard?.radioNoRing ?? 0],
  ["sideways scroller the keyboard cannot reach (engine)", (r) => r.engine?.find((v) => v.id === "scrollable-region-focusable")?.nodes ?? 0],
  ["rooms rail not moved by the arrow keys", (r) => (r.rail?.present === true && r.rail.scrollable && r.rail.movedBy <= 0 ? 1 : 0)],
  ...["aria-prohibited-attr", "summary-name", "definition-list", "page-has-heading-one", "heading-order", "landmark-one-main"]
    .map((id) => [`${id} (engine)`, (r) => r.engine?.find((v) => v.id === id)?.nodes ?? 0]),
  ["operating settings refused (403)", (r) => (r.apiErrors ?? []).filter((e) => e.includes("/operating-settings 403")).length],
  ["failed loads", (r) => (r.failed === undefined ? 0 : 1)],
];

const lines = ["# Before (default branch's web sources) and after (the candidate), the same stack and data", ""];
lines.push("| Measure | Before | After | Pages before | Pages after |", "|---|---|---|---|---|");
const findings = [];
for (const [name, value] of MEASURES) {
  const sum = (rows) => rows.reduce((total, r) => total + value(r), 0);
  const pages = (rows) => rows.filter((r) => value(r) > 0).length;
  lines.push(`| ${name} | ${String(sum(before))} | ${String(sum(after))} | ${String(pages(before))} | ${String(pages(after))} |`);
  findings.push(`${name}: ${String(sum(before))} before, ${String(sum(after))} after`);
}
lines.push("", "## Per page (before → after; only where either is not 0)", "");
lines.push("| Page | Measure | Before | After |", "|---|---|---|---|");
for (const r of before) {
  const a = afterBy.get(key(r));
  for (const [name, value] of MEASURES) {
    const b = value(r); const c = a === undefined ? "missing" : value(a);
    if (b !== 0 || c !== 0) lines.push(`| ${key(r)} | ${name} | ${String(b)} | ${String(c)} |`);
  }
}
lines.push("", "## Every other rule of the engine, totals", "", "| Rule | Before | After |", "|---|---|---|");
const ruleTotals = (rows) => { const map = new Map(); for (const r of rows) for (const v of r.engine ?? []) map.set(v.id, (map.get(v.id) ?? 0) + v.nodes); return map; };
const rb = ruleTotals(before); const ra = ruleTotals(after);
for (const id of [...new Set([...rb.keys(), ...ra.keys()])].sort()) lines.push(`| ${id} | ${String(rb.get(id) ?? 0)} | ${String(ra.get(id) ?? 0)} |`);
lines.push("", "## Names that still drop or do not lead with their words, after (examples)", "");
for (const r of after) for (const e of r.names?.examples ?? []) lines.push(`- ${key(r)}: ${e.el} shows "${e.shows}", named "${e.named}" (${e.contained ? "held, not first" : "not held"})`);
writeFileSync(join(out, "compare.md"), `${lines.join("\n")}\n`);

// ------------------------------------------------------------------------------------------------ names
// Every control's whole name, as Chromium's accessibility tree gives it, with its length and its description,
// longest first, page by page: what a screen reader really says. "shows" is the text as the page holds it;
// "drawn in capitals" marks a control whose sheet sets some of it in capitals (read out as written).
for (const [label, rows] of [["before", before], ["after", after]]) {
  const out2 = [`# Every control's name ${label === "before" ? "on the default branch's sources" : "on the candidate"}, longest first`, ""];
  for (const r of rows) {
    out2.push(`## ${key(r)}`, "", "| Length | Role | Name | Description | Shows | Capitals |", "|---|---|---|---|---|---|");
    for (const c of r.names?.all ?? []) {
      const cell = (text) => String(text).replace(/\|/gu, "\\|").replace(/\s+/gu, " ");
      out2.push(`| ${String(c.length)} | ${cell(c.role)} | ${cell(c.name)} | ${cell(c.description)} | ${cell(c.shows)} | ${c.caps ? "drawn in capitals" : ""} |`);
    }
    out2.push("");
  }
  writeFileSync(join(out, `names-${label}.md`), `${out2.join("\n")}\n`);
}
const longest = (rows) => rows.flatMap((r) => (r.names?.all ?? []).map((c) => ({ page: key(r), ...c }))).sort((a, b) => b.length - a.length)[0];
for (const [label, rows] of [["before", before], ["after", after]]) {
  const top = longest(rows);
  if (top !== undefined) findings.push(`longest name ${label}: ${String(top.length)} characters, ${top.el} on ${top.page}`);
}

// ------------------------------------------------------------------------------------------------ pixels
const shots = (label) => (existsSync(join(out, label, "shots")) ? readdirSync(join(out, label, "shots")).filter((f) => f.endsWith(".png")) : []);
const pairs = shots("before").filter((file) => shots("after").includes(file));
const pixelLines = ["# Screenshots, before and after, compared pixel by pixel", "", "| Screenshot | Size before | Size after | Pixels differing |", "|---|---|---|---|"];
if (pairs.length > 0) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const file of pairs) {
    const a = readFileSync(join(out, "before", "shots", file)).toString("base64");
    const b = readFileSync(join(out, "after", "shots", file)).toString("base64");
    const result = await page.evaluate(async ([one, two]) => {
      const load = (data) => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = `data:image/png;base64,${data}`; });
      const [x, y] = await Promise.all([load(one), load(two)]);
      const size = (image) => `${String(image.naturalWidth)}x${String(image.naturalHeight)}`;
      if (x.naturalWidth !== y.naturalWidth || x.naturalHeight !== y.naturalHeight) return { a: size(x), b: size(y), differing: "sizes differ" };
      const pixels = (image) => { const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight); const g = canvas.getContext("2d"); g.drawImage(image, 0, 0); return g.getImageData(0, 0, image.naturalWidth, image.naturalHeight).data; };
      const p = pixels(x); const q = pixels(y);
      let differing = 0;
      for (let i = 0; i < p.length; i += 4) if (p[i] !== q[i] || p[i + 1] !== q[i + 1] || p[i + 2] !== q[i + 2]) differing += 1;
      return { a: size(x), b: size(y), differing };
    }, [a, b]).catch((error) => ({ a: "?", b: "?", differing: `could not compare: ${String(error).slice(0, 80)}` }));
    pixelLines.push(`| ${file} | ${result.a} | ${result.b} | ${String(result.differing)} |`);
  }
  await browser.close();
}
writeFileSync(join(out, "pixels.md"), `${pixelLines.join("\n")}\n`);
const same = pixelLines.filter((line) => line.endsWith("| 0 |")).length;
findings.push(`screenshots: ${String(pairs.length)} pairs, ${String(same)} identical to the pixel (pixels.md names the rest)`);
for (const finding of findings) console.log(finding);
