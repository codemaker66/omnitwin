// Lab only. node bench.mjs <the entry> <results>, from packages/web: measures in Chromium, the guards in turn.
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
const require = createRequire(`${process.cwd()}/package.json`);
const { chromium } = require("@playwright/test");
const { buildSync } = createRequire(require.resolve("vite"))("esbuild");
const own = (name) => `${process.cwd()}/node_modules/${name}`;
const script = buildSync({ entryPoints: [process.argv[2]], bundle: true, minify: true, format: "iife", write: false, define: { "process.env.NODE_ENV": '"production"' }, alias: { react: own("react"), "react-dom": own("react-dom") } }).outputFiles[0].text;
console.log(`built: ${String(script.length)} characters`);
const ROWS = Number(process.env.ROWS ?? 20_000), TIMES = 5, ROUNDS = Number(process.env.ROUNDS ?? 12), GUARDS = ["none", "looksAway", "none again", "looksAlways"];
const browser = await chromium.launch();
const all = [];
const fresh = async () => { const page = await browser.newPage(); await page.setContent("<!doctype html><title>bench</title><body>"); await page.addScriptTag({ content: script }); return page; };
{ const page = await fresh(); console.log("order", JSON.stringify(await page.evaluate(() => window.order()))); await page.close(); }
for (let round = 0; round < ROUNDS; round += 1) for (let turn = 0; turn < GUARDS.length; turn += 1) {
  const guard = GUARDS[(round + turn) % GUARDS.length], page = await fresh();
  const took = await page.evaluate(([name, rows, times]) => window.churn(name, rows, times), [guard, ROWS, TIMES]);
  all.push({ round, guard, took }); await page.close();
}
await browser.close();
writeFileSync(process.argv[3], JSON.stringify(all));
const median = (numbers) => { const sorted = [...numbers].sort((a, b) => a - b), half = Math.floor(sorted.length / 2); return sorted.length % 2 === 1 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2; };
const sum = (numbers) => numbers.reduce((total, one) => total + one, 0);
for (const what of ["all", "draw", "change", "remove"]) {
  const of = (guard) => all.filter((one) => one.guard === guard).map((one) => sum(one.took[what]));
  const base = of("none");
  console.log(what, GUARDS.map((guard) => { const own = of(guard); return `${guard} ${median(own).toFixed(1)} ms (${((median(own) / median(base) - 1) * 100).toFixed(1)} %, round by round ${((median(own.map((ms, round) => ms / base[round])) - 1) * 100).toFixed(1)} %)`; }).join("; "));
}
