// Where the processor went: a .cpuprofile by package and by function.  node prof.mjs <file> [<how many lines>]
import { readFileSync } from "node:fs";
const files = process.argv.slice(2).filter((a) => a.endsWith(".cpuprofile"));
const top = Number(process.argv.find((a) => /^\d+$/u.test(a)) ?? 12);
const owner = (url, name) => {
  if (name === "(garbage collector)") return "garbage collector";
  if (name === "(idle)") return null;
  if (name === "(program)") return "(program: native code)";
  if (url === "") return `(built in) ${name}`;
  if (url.startsWith("node:")) return `node: ${url.slice(5).split("/").slice(0, 2).join("/")}`;
  const parts = url.split("/node_modules/"); if (parts.length > 1) { const last = parts.at(-1).split("/"); const p = last[0].startsWith("@") ? `${last[0]}/${last[1]}` : last[0]; return p === "@omnitwin/types" ? "OUR types" : p; }
  if (/\/types\/dist\//u.test(url)) return "OUR types";
  return "OUR api";
};
for (const file of files) {
  const p = JSON.parse(readFileSync(file, "utf8")); const per = Number(/-x(\d+)\.cpuprofile$/u.exec(file)?.[1] ?? 1);
  const nodes = new Map(p.nodes.map((n) => [n.id, n]));
  const self = new Map(); p.samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (p.timeDeltas[i] ?? 0)));
  const byOwner = new Map(); const byFunction = new Map(); let total = 0;
  for (const [id, us] of self) {
    const { callFrame: f } = nodes.get(id); const who = owner(f.url, f.functionName); if (who === null) continue;
    total += us; byOwner.set(who, (byOwner.get(who) ?? 0) + us);
    const line = `${f.functionName || "(top of file)"} ${f.url.split("/").slice(-3).join("/")}:${f.lineNumber + 1}`; byFunction.set(line, (byFunction.get(line) ?? 0) + us);
  }
  // Time under each function, itself and all it calls, counted once for a function that calls itself.
  const parent = new Map(); for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const under = new Map();
  for (const [id, us] of self) { const seen = new Set(); for (let at = id; at !== undefined; at = parent.get(at)) { const f = nodes.get(at).callFrame; const line = `${f.functionName || "(top of file)"} ${f.url.split("/").slice(-3).join("/")}:${f.lineNumber + 1}`; if (seen.has(line)) continue; seen.add(line); under.set(line, (under.get(line) ?? 0) + us); } }
  const show = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, us]) => `  ${(us / 1000 / per).toFixed(1).padStart(8)} ms ${(100 * us / total).toFixed(0).padStart(3)}%  ${k}`).join("\n");
  console.log(`\n== ${file.split("/").at(-1)}: ${(total / 1000 / per).toFixed(1)} ms of work${per > 1 ? " per go" : ""}\n by owner\n${show(byOwner, top)}\n by function (itself)\n${show(byFunction, top)}\n by function (and all it calls)\n${show(new Map([...under].filter(([k]) => !/^\((root|idle|program)/u.test(k) && !k.includes("node:"))), top * 2)}`);
}
