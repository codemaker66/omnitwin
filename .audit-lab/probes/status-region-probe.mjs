// A probe for the lane only (never part of the repository's own cases, never run in its CI): does the status region
// that Run of show keeps on the page before its words leave a gap in the Handoff pack section when it is empty?
//
// Run from the web package, after the browser is installed:
//   node ../../.audit-lab/probes/status-region-probe.mjs [<stylesheet>] [<tag for the results file>]
//
// The section is built from the same markup as the panel (a section with its label and its body, then the region, the
// binding note and the Compile button), under the panel's own stylesheet, and measured by Chromium itself: boxes from
// getBoundingClientRect, spacing from the boxes, rows and gaps from computed styles. It is measured three ways: with
// the region gone altogether, with it on the page and empty, and with it holding its words. The region must make no
// difference to the spacing while it is empty. Exit 0 when it makes none, 1 when it does.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const stylesheet = process.argv[2] ?? "src/components/editor/cockpit/LensPanel.css";
const tag = process.argv[3] ?? "head";
const css = readFileSync(stylesheet, "utf8");
const require = createRequire(path.resolve("package.json"));
const { chromium } = require("@playwright/test");

const WORDS = "Event unavailable. The pack compiles without the event, so it won't reach the event day board.";
const REGION = {
  gone: "",
  empty: "<div class=\"lens-panel__status\" role=\"status\" id=\"region\"></div>",
  words: `<div class=\"lens-panel__status\" role=\"status\" id=\"region\"><p class=\"lens-panel__note lens-panel__note--warn\">${WORDS}</p></div>`,
};

function pageFor(region) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
*, *::before, *::after { animation: none !important; transition: none !important; }
body { margin: 0; width: 380px; }
${css}
</style></head><body>
<aside class="lens-panel" aria-label="Run of show" style="height: auto; overflow: visible;">
  <header class="lens-panel__head"><span class="lens-panel__head-copy"><span class="lens-panel__title">Run of show</span></span></header>
  <div class="lens-panel__body">
    <section class="lens-panel__section" id="section">
      <h3 class="lens-panel__section-label" id="label">Handoff pack</h3>
      <div class="lens-panel__section-body" id="body">
        ${region}
        <p class="lens-panel__note" id="binding">Not attached to the event yet. Compiling attaches the pack to it.</p>
        <div class="lens-panel__actions" id="compile"><button type="button" class="lens-panel__button">Compile ops handoff pack</button></div>
      </div>
    </section>
  </div>
</aside></body></html>`;
}

function measure() {
  const box = (id) => {
    const element = document.getElementById(id);
    if (element === null) return null;
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  };
  const style = (id, names) => {
    const element = document.getElementById(id);
    if (element === null) return null;
    const computed = getComputedStyle(element);
    return Object.fromEntries(names.map((name) => [name, computed.getPropertyValue(name)]));
  };
  return {
    label: box("label"), region: box("region"), binding: box("binding"), compile: box("compile"), body: box("body"), section: box("section"),
    regionStyle: style("region", ["position", "display", "margin-bottom", "height"]),
    bodyStyle: style("body", ["display", "row-gap"]),
    sectionStyle: style("section", ["display", "row-gap"]),
  };
}

const round = (value) => Math.round(value * 100) / 100;

const browser = await chromium.launch();
const results = {};
try {
  for (const [state, region] of Object.entries(REGION)) {
    const page = await browser.newPage({ viewport: { width: 420, height: 800 } });
    await page.setContent(pageFor(region));
    const m = await page.evaluate(measure);
    const first = m.region !== null && state === "words" ? m.region : m.binding;
    results[state] = {
      regionBox: m.region === null ? null : { y: round(m.region.y), height: round(m.region.height) },
      regionStyle: m.regionStyle,
      bodyGap: m.bodyStyle?.["row-gap"],
      sectionGap: m.sectionStyle?.["row-gap"],
      // From the label's bottom edge to the first thing the section shows, and on to the Compile button.
      labelToFirst: round(first.y - (m.label.y + m.label.height)),
      bindingToCompile: round(m.compile.y - (m.binding.y + m.binding.height)),
      regionToBinding: m.region === null ? null : round(m.binding.y - (m.region.y + m.region.height)),
      sectionHeight: round(m.section.height),
    };
    await page.close();
  }
} finally {
  await browser.close();
}

const lines = [];
for (const [state, r] of Object.entries(results)) {
  lines.push(`${state}: region ${r.regionBox === null ? "absent" : `at ${String(r.regionBox.y)} high ${String(r.regionBox.height)}`}; ${r.regionStyle === null ? "no region style" : `position ${r.regionStyle.position}, margin-bottom ${r.regionStyle["margin-bottom"]}`}; grid gap ${String(r.bodyGap)}; label to first line ${String(r.labelToFirst)}; binding note to Compile ${String(r.bindingToCompile)}; region to binding note ${r.regionToBinding === null ? "none" : String(r.regionToBinding)}; section ${String(r.sectionHeight)} high`);
}
const same = results.empty.labelToFirst === results.gone.labelToFirst
  && results.empty.bindingToCompile === results.gone.bindingToCompile
  && results.empty.sectionHeight === results.gone.sectionHeight;
const extra = round(results.empty.sectionHeight - results.gone.sectionHeight);
lines.push(same
  ? "verdict: the empty region leaves no gap (the section is as high as with the region gone)"
  : `verdict: the empty region leaves a gap (the section is ${String(extra)} higher than with the region gone)`);

console.log(lines.join("\n"));
if (process.env.LAB_OUT !== undefined) {
  const folder = path.join(process.env.LAB_OUT, "notes");
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, `status-region-${tag}.txt`), `${lines.join("\n")}\n`);
}
process.exit(same ? 0 : 1);
