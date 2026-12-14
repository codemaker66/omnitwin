// T-876 probe only, never to be merged: puts the probe's three edits onto another checkout of the repository, so two
// trees can be timed on the path product hosts take. Usage: node t876-product-path-patch.mjs <tree root>
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = process.argv[2];
if (root === undefined) throw new Error("usage: node t876-product-path-patch.mjs <tree root>");
const here = path.dirname(fileURLToPath(import.meta.url));

function edit(file, pairs) {
  const target = path.join(root, file);
  let text = readFileSync(target, "utf8");
  const crlf = text.includes("\r\n");
  if (crlf) text = text.split("\r\n").join("\n");
  for (const [from, to] of pairs) {
    const at = text.indexOf(from);
    if (at < 0 || text.indexOf(from, at + 1) >= 0) throw new Error(`${file}: not found exactly once: ${from.slice(0, 70)}`);
    text = text.slice(0, at) + to + text.slice(at + from.length);
  }
  writeFileSync(target, crlf ? text.split("\n").join("\r\n") : text);
}

edit("packages/web/src/lib/splat-access.ts", [[
  `  if (host !== undefined && isProductHost(host)) return false;\n`,
  `  if (host !== undefined && isProductHost(host)) return false;\n  try {\n    if (typeof window !== "undefined" && window.localStorage.getItem("venviewer.e2e.splats") === "off") return false;\n  } catch { /* storage refused: as if the key were absent */ }\n`,
]]);
edit("packages/web/playwright.config.ts", [
  [
    `  reporter: process.env["CI"] !== undefined\n    ? [["line"], ["github"], ["json", { outputFile: "playwright-report/results.json" }]]\n    : "html",`,
    `  reporter: [["list"], ["./e2e/t876-steps-reporter.ts"]],`,
  ],
  [
    `        localStorage: [{ name: "venviewer.planner.eventKind", value: JSON.stringify({ version: 1, entries: [], quiet: true }) }],`,
    `        localStorage: [\n          { name: "venviewer.planner.eventKind", value: JSON.stringify({ version: 1, entries: [], quiet: true }) },\n          ...(process.env["T876_SPLATS_OFF"] === undefined ? [] : [{ name: "venviewer.e2e.splats", value: "off" }]),\n        ],`,
  ],
]);
copyFileSync(path.join(here, "t876-steps-reporter.ts"), path.join(root, "packages/web/e2e/t876-steps-reporter.ts"));
console.log(`patched ${root}`);
