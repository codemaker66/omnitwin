// Reads the counts the chains leave (notes/their-version-<variant>.jsonl, under one or more result folders) and
// compares the versions on the seeds every one of them ran: each rate with a 95 % Wilson interval, each difference
// with Newcombe's interval, and the smallest difference these many sessions would find four times in five.
//   node compare.mjs <results folder>...
// Runs nowhere but where the results are read; the chains do not call it.
import fs from "node:fs";
import path from "node:path";

const Z = 1.959964;
const POWER_Z = 0.841621;

function wilson(hits, n) {
  if (n === 0) return [0, 0];
  const p = hits / n;
  const centre = (p + (Z * Z) / (2 * n)) / (1 + (Z * Z) / n);
  const half = (Z / (1 + (Z * Z) / n)) * Math.sqrt((p * (1 - p)) / n + (Z * Z) / (4 * n * n));
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/** Newcombe's hybrid score interval for p1 - p2. */
function newcombe(h1, n1, h2, n2) {
  const p1 = h1 / n1;
  const p2 = h2 / n2;
  const [l1, u1] = wilson(h1, n1);
  const [l2, u2] = wilson(h2, n2);
  const d = p1 - p2;
  return [d - Math.sqrt((p1 - l1) ** 2 + (u2 - p2) ** 2), d + Math.sqrt((u1 - p1) ** 2 + (p2 - l2) ** 2)];
}

/** The smallest rise over a base rate p that n sessions a side would find (two-sided 5 %, power 80 %). */
function smallestFound(p, n) {
  let rise = 0;
  for (let step = 0; step < 4000; step += 1) {
    rise = (step + 1) / (n * 4);
    const q = p + rise;
    const pooled = (p + q) / 2;
    const needed = (Z * Math.sqrt(2 * pooled * (1 - pooled)) + POWER_Z * Math.sqrt(p * (1 - p) + q * (1 - q))) ** 2 / (rise * rise);
    if (needed <= n) return rise;
  }
  return rise;
}

const rows = new Map();
for (const folder of process.argv.slice(2)) {
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
  for (const file of walk(folder).filter((name) => /their-version-.*\.jsonl$/u.test(name))) {
    const variant = path.basename(file).replace(/^their-version-/u, "").replace(/\.jsonl$/u, "");
    const list = rows.get(variant) ?? [];
    for (const line of fs.readFileSync(file, "utf8").split("\n")) if (line.trim() !== "") list.push(JSON.parse(line));
    rows.set(variant, list);
  }
}

const families = [["sessions", (v) => v.endsWith("-sessions")], ["links up", (v) => v.endsWith("-sessions-links-up")], ["both repairs", (v) => v.endsWith("-both-repairs")]];
const measures = {
  "sessions asked": (o) => o.questions > 0,
  "sessions with their version pressed": (o) => o.theirVersion.length > 0,
  "given-up work back (sessions)": (o) => o.theirVersion.some((r) => r.fired !== null),
  "yielded removal back or held twice (sessions)": (o) => o.yieldedBack.length > 0 || o.stepTwice.length > 0,
  "yielded removal back (sessions)": (o) => o.yieldedBack.length > 0,
  "step holding one id twice (sessions)": (o) => o.stepTwice.length > 0,
  "reload reopens an unheard save (sessions)": (o) => o.unheardBack.length > 0,
  "odd ending (sessions)": (o) => o.odd,
};
const perPress = (o) => o.theirVersion.filter((r) => !r.actedSince && r.givenUp > 0);
for (const [family, inFamily] of families) {
  const variants = [...rows.keys()].filter(inFamily);
  if (variants.length === 0) continue;
  const key = (o) => `${o.seed} ${o.ground}`;
  const common = variants.map((v) => new Set(rows.get(v).map(key))).reduce((a, b) => new Set([...a].filter((k) => b.has(k))));
  console.log(`\n== ${family}: ${variants.join(", ")}; ${common.size} sessions every one ran`);
  const of = (v) => rows.get(v).filter((o) => common.has(key(o)));
  for (const [name, test] of Object.entries(measures)) {
    const line = variants.map((v) => {
      const list = of(v);
      const hits = list.filter(test).length;
      const [lo, hi] = wilson(hits, list.length);
      return `${v} ${hits}/${list.length} (${(lo * 100).toFixed(3)}-${(hi * 100).toFixed(3)} %)`;
    });
    console.log(`${name}: ${line.join(" | ")}`);
  }
  const pressLine = variants.map((v) => {
    const presses = of(v).flatMap(perPress);
    const hits = presses.filter((r) => r.fired !== null).length;
    const [lo, hi] = wilson(hits, presses.length);
    return `${v} ${hits}/${presses.length} (${(lo * 100).toFixed(2)}-${(hi * 100).toFixed(2)} %)`;
  });
  console.log(`given-up work back per press that gave work up, person not acting since: ${pressLine.join(" | ")}`);
  for (let i = 0; i < variants.length; i += 1) {
    for (let j = i + 1; j < variants.length; j += 1) {
      const a = of(variants[i]);
      const b = of(variants[j]);
      for (const [name, test] of Object.entries(measures)) {
        const ha = a.filter(test).length;
        const hb = b.filter(test).length;
        const [lo, hi] = newcombe(ha, a.length, hb, b.length);
        const base = Math.max(ha / a.length, hb / b.length, 1 / a.length);
        console.log(`  ${variants[i]} - ${variants[j]}, ${name}: ${((ha / a.length - hb / b.length) * 100).toFixed(3)} points (${(lo * 100).toFixed(3)} to ${(hi * 100).toFixed(3)}); a rise of ${(smallestFound(base, Math.min(a.length, b.length)) * 100).toFixed(3)} points over ${(base * 100).toFixed(3)} % would be found`);
      }
      const pa = a.flatMap(perPress);
      const pb = b.flatMap(perPress);
      const ha = pa.filter((r) => r.fired !== null).length;
      const hb = pb.filter((r) => r.fired !== null).length;
      if (pa.length > 0 && pb.length > 0) {
        const [lo, hi] = newcombe(ha, pa.length, hb, pb.length);
        console.log(`  ${variants[i]} - ${variants[j]}, given-up work back per press: ${((ha / pa.length - hb / pb.length) * 100).toFixed(2)} points (${(lo * 100).toFixed(2)} to ${(hi * 100).toFixed(2)})`);
      }
    }
  }
}
