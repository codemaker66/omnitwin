// Measures master's 2D room page at many windows, as it is and with the side panes made to scroll (the change's rule,
// put in by a style tag): the bar's height and the bar's words with something else at their centre, the drawing's
// canvas, the room's outline, and the area of the room's outline that the drawing's toolbar and coordinates stand over.
//   node probe-thresholds.mjs --build <built web folder> --widths 900,1024 --from 300 --to 1200 --step 10 --out <file>
import { writeFileSync } from "node:fs";
import { chromium, serveBuild } from "./planner-lib.mjs";

const option = (name) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? undefined : process.argv[at + 1]; };
const widths = option("widths").split(",").map(Number);
const [from, to, step] = [Number(option("from")), Number(option("to")), Number(option("step"))];

const MEASURE = () => {
  const bar = document.querySelector(".bp-status-bar");
  const canvas = document.querySelector(".bp-canvas");
  const room = canvas.querySelector("svg > g > rect[fill='none']");
  const c = canvas.getBoundingClientRect();
  const r = room.getBoundingClientRect();
  const floating = [...canvas.children].filter((one) => getComputedStyle(one).position === "absolute" && one.getBoundingClientRect().width > 0);
  const boxes = floating.map((one) => one.getBoundingClientRect());
  const tool = boxes.find((b) => Math.abs(b.left - c.left - 14) < 2) ?? null;
  const coords = boxes.find((b) => Math.abs(c.right - b.right - 14) < 2) ?? null;
  // The room's outline as the canvas shows it: clipped to the canvas, which hides what runs past it.
  const visible = { left: Math.max(r.left, c.left), top: Math.max(r.top, c.top), right: Math.min(r.right, c.right), bottom: Math.min(r.bottom, c.bottom) };
  const over = (b) => (b === null ? 0 : Math.max(0, Math.min(visible.right, b.right) - Math.max(visible.left, b.left)) * Math.max(0, Math.min(visible.bottom, b.bottom) - Math.max(visible.top, b.top)));
  let covered = 0;
  const walker = document.createTreeWalker(bar, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    for (const match of (node.textContent ?? "").matchAll(/\S+/gu)) {
      const range = document.createRange();
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const b = range.getBoundingClientRect();
      const x = b.left + b.width / 2; const y = b.top + b.height / 2;
      if (y < 0 || y >= innerHeight) continue;
      const hit = document.elementFromPoint(x, y);
      if (hit === null || !bar.contains(hit)) covered += 1;
    }
  }
  const round = (v) => Math.round(v * 10) / 10;
  return {
    barH: round(bar.getBoundingClientRect().height), covered,
    canvas: [round(c.width), round(c.height)], roomTop: round(r.top - c.top), roomH: round(r.height),
    toolBottom: tool === null ? null : round(tool.bottom - c.top), overTool: Math.round(over(tool)), overCoords: Math.round(over(coords)),
    pageH: document.scrollingElement.scrollHeight,
  };
};

const server = await serveBuild(option("build"));
const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const out = [];
try {
  const context = await browser.newContext({ viewport: { width: widths[0], height: from }, deviceScaleFactor: 1, timezoneId: "Europe/London", locale: "en-GB" });
  await context.route(() => true, (route) => (new URL(route.request().url()).origin === new URL(server.base).origin || route.request().url().startsWith("data:") ? route.continue() : route.abort("blockedbyclient")));
  const page = await context.newPage();
  await page.goto(`${server.base}/blueprint`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.locator(".bp-status-bar").waitFor({ state: "visible", timeout: 30000 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (const width of widths) {
    for (let height = from; height <= to; height += step) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => { document.getElementById("probe-rule")?.remove(); });
      const master = await page.evaluate(MEASURE);
      await page.evaluate(() => { const s = document.createElement("style"); s.id = "probe-rule"; s.textContent = ".bp-left,.bp-right{overflow-y:auto!important}"; document.head.append(s); });
      const scrolled = await page.evaluate(MEASURE);
      out.push({ width, height, master, scrolled });
    }
  }
} finally {
  await browser.close();
  server.close();
}
writeFileSync(option("out"), `${JSON.stringify(out)}\n`);
// A summary: per width, the shortest height from which, all the way up, the scrolling panes leave every bar word clear and
// cover no more of the room than master does.
const lines = [];
for (const width of widths) {
  const rows = out.filter((one) => one.width === width);
  const clean = (one) => one.scrolled.covered === 0 && one.scrolled.overTool + one.scrolled.overCoords <= one.master.overTool + one.master.overCoords;
  let lowest = null;
  for (let i = rows.length - 1; i >= 0 && clean(rows[i]); i -= 1) lowest = rows[i].height;
  const bars = [...new Set(rows.map((one) => one.scrolled.barH))].join("/");
  const masterCovered = rows.filter((one) => one.master.covered > 0).map((one) => one.height);
  lines.push(`  probe ${String(width)}: clean from ${String(lowest)} px tall upward; bar ${bars} px; master's bar covered at ${masterCovered.length === 0 ? "none" : `${String(Math.min(...masterCovered))}-${String(Math.max(...masterCovered))}`}`);
}
const results = process.env.FRAMES_RESULTS;
if (results !== undefined) writeFileSync(results, `${lines.join("\n")}\n`, { flag: "a" });
console.log(lines.join("\n"));
