// node read.mjs <web folder of the tree that ran> <waits.json>...   Every wait beside its limit, the nearest first.
import { readFileSync } from "node:fs";
import { join } from "node:path";
const [web, ...files] = process.argv.slice(2), all = files.map((file) => JSON.parse(readFileSync(file, "utf8")));
const source = new Map(), lines = (file) => { if (!source.has(file)) { let text = ""; try { text = readFileSync(join(web, "e2e", file), "utf8"); } catch { try { text = readFileSync(join(web, file), "utf8"); } catch { /* not ours */ } } source.set(file, text.split(/\r?\n/u)); } return source.get(file); };
/** The limit written at the wait: from its line to the end of its statement; five seconds when none is. A name is looked up in the file. */
const limitOf = (step) => {
  const from = lines(step.file).slice(step.line - 1, step.line + 5), end = from.findIndex((line) => /;\s*(?:\/\/.*)?$/u.test(line)), text = from.slice(0, end === -1 ? 6 : end + 1).join(" ");
  const said = /timeout:\s*([\w.]+)/u.exec(text)?.[1]; if (said === undefined) return step.kind === "expect" ? 5000 : null;
  if (/^[\d_]+$/u.test(said)) return Number(said.replaceAll("_", ""));
  const named = new RegExp(`\\b${said}\\s*=\\s*([\\d_]+)`, "u").exec(lines(step.file).join("\n"))?.[1]; return named === undefined ? NaN : Number(named.replaceAll("_", ""));
};
const waits = all.flatMap((one) => one.steps).map((step) => ({ ...step, limit: limitOf(step) }));
const places = new Map();
for (const one of waits) { const key = `${one.file}:${one.line}`; const kept = places.get(key); if (kept === undefined || one.ms > kept.ms) places.set(key, { ...one, times: (kept?.times ?? 0) + 1 }); else kept.times += 1; }
const near = [...places.values()].filter((one) => one.kind === "expect").sort((a, b) => b.ms / b.limit - a.ms / a.limit);
console.log(`${all.flatMap((one) => one.cases).length} cases; waits that used half of their limit or more: ${near.filter((one) => one.ms / one.limit >= 0.5).length} places`);
for (const one of near.slice(0, Number(process.env.SHOW ?? 40))) console.log(`${String(Math.round(one.ms / one.limit * 100)).padStart(4)}%  ${String(one.ms).padStart(6)} of ${one.limit} ms  x${one.times}  ${one.file}:${one.line}  ${one.what.slice(0, 80)}${one.failed ? "  FAILED" : ""}\n        in ${one.of}`);
console.log("\nCases that used two thirds of their own limit or more:");
for (const one of all.flatMap((kept) => kept.cases).filter((one) => one.limit > 0 && one.ms / one.limit >= 0.66).sort((a, b) => b.ms / b.limit - a.ms / a.limit).slice(0, 40)) console.log(`${String(Math.round(one.ms / one.limit * 100)).padStart(4)}%  ${one.ms} of ${one.limit} ms  ${one.status}${one.retry ? ` (try ${one.retry + 1})` : ""}  ${one.of}`);
