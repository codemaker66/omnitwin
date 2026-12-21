// A planted fault for the frames' settle bound, never merged: the ribbon is told the width of its strip 800 ms after the
// strip changes size, so the bar, once its fold is opened, stands still at the shut fold's scale for a while and is then
// drawn again at the opened width. The settle bound must fail every screen of a build with it. Changes the checkout only.
//   node .checks-lab/plant-slow-redraw.mjs
import { readFileSync, writeFileSync } from "node:fs";

const file = "packages/web/src/components/editor/cockpit/WhenRibbon.tsx";
const from = "    const observer = new ResizeObserver(measure);";
const to = "    const observer = new ResizeObserver(() => { setTimeout(measure, 800); });";
const text = readFileSync(file, "utf8");
const found = text.split(from).length - 1;
if (found !== 1) { console.log(`the text to change is found ${String(found)} times, not once`); process.exit(1); }
writeFileSync(file, text.replace(from, to));
console.log("planted: the strip's width is told 800 ms late");
