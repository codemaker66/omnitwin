// The checks' colour reader against what Chromium itself paints: every colour is computed by the page, read, and painted on a canvas.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(`${process.cwd()}/package.json`);
const { chromium } = require("@playwright/test");
const { transformSync } = createRequire(require.resolve("vite"))("esbuild");
const source = transformSync(readFileSync("src/test/in-page-colour.ts", "utf8"), { loader: "ts" }).code.replace(/^export \{[^]*$/mu, "").replace("export function", "function");
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent("<div id=a></div><canvas width=1 height=1></canvas>");
const rows = await page.evaluate(`(() => { ${source}
  const mixes = ["#2e382e", "rgb(255 253 248 / 0.5)", "hsl(20 40% 40%)", "color-mix(in srgb, #21382e 88%, black)", "color-mix(in srgb, #986246 14%, transparent)", "color-mix(in srgb, #fffdf8 60%, #2e382e)",
    "color-mix(in oklab, #986246 30%, white)", "color-mix(in oklch, #21382e 50%, #986246)", "oklab(0.6 0.1 0.05)", "oklch(0.7 0.12 150)", "transparent"];
  const box = document.getElementById("a"), paint = document.querySelector("canvas").getContext("2d", { willReadFrequently: true });
  return mixes.map((asked) => {
    box.style.backgroundColor = ""; box.style.backgroundColor = asked;
    const said = getComputedStyle(box).backgroundColor, read = readColour(said);
    // On white, as a page would show it.
    paint.fillStyle = "#fff"; paint.fillRect(0, 0, 1, 1); paint.fillStyle = said; paint.fillRect(0, 0, 1, 1);
    const painted = [...paint.getImageData(0, 0, 1, 1).data].slice(0, 3), over = [read.r, read.g, read.b].map((c) => c * read.a + 255 * (1 - read.a));
    return { asked, said, painted, off: Math.max(...over.map((c, i) => Math.abs(c - painted[i]))) };
  });
})()`);
for (const { asked, said, painted, off } of rows) console.log(`${off <= 1.01 ? "same" : "OFF"} by ${off.toFixed(2)}  ${asked}  ->  ${said}  painted ${painted}`);
await browser.close();
