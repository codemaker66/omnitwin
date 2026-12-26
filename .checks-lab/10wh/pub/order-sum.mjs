// The order trial, put together. For every device, visit and measure: the middle and worst of each build, and pair by pair (same go) against "after" and "before": how many of seven are sooner, and the middle of the differences.
import { readFileSync, readdirSync } from "node:fs";
const dir = process.argv[2], rows = [];
for (const f of readdirSync(dir).filter((n) => /^visit-.*\.json$/u.test(n))) { const j = JSON.parse(readFileSync(`${dir}/${f}`, "utf8")); for (const r of j.rows) rows.push({ build: j.args.label, device: j.args.device, go: Number(j.args.go), ...r }); }
const mid = (l) => { const s = l.filter(Number.isFinite).sort((a, b) => a - b); return s.length === 0 ? null : s[Math.floor(s.length / 2)]; }, worst = (l) => Math.max(...l.filter(Number.isFinite));
const look = { words: (r) => r.ready, photograph: (r) => r.more, usable: (r) => r.alive, "first paint": (r) => r.firstPaint, "largest paint": (r) => r.largest?.at, shift: (r) => Math.round((r.shift ?? 0) * 10000) / 10000 };
const press = { "link's words seen": (r) => r.press?.seen?.at, "press arrives": (r) => r.press?.down?.at, "what it leads to stands": (r) => r.press?.stands?.at };
const table = (device, visit, name, take, builds, label = (b) => b) => {
  const of = (b) => rows.filter((r) => r.build === label(b) && r.device === device && r.visit === visit), cells = builds.map((b) => { const v = of(b).map(take); return `${b} ${mid(v)}/${worst(v)} n${v.filter(Number.isFinite).length}`; });
  if (cells.every((c) => c.includes("null"))) return;
  const pairs = [];
  for (const [is, was] of [["sheet", "after"], ["all", "after"], ["all", "sheet"], ["after", "before"], ["all", "before"]]) {
    if (!builds.includes(is) || !builds.includes(was)) continue;
    const apart = of(was).map((w) => take(of(is).find((r) => r.go === w.go) ?? {}) - take(w)).filter(Number.isFinite);
    pairs.push(`${is} less ${was}: middle ${mid(apart)}, sooner in ${apart.filter((x) => x < 0).length} of ${apart.length} [${apart.map((x) => Math.round(x)).join(" ")}]`);
  }
  console.log(`order | ${device} ${visit} ${name} | ${cells.join(" | ")} || ${pairs.join(" | ")}`);
};
const failed = rows.filter((r) => r.failed !== undefined); console.log(`order | ${rows.length} visits, ${failed.length} failed${failed.map((r) => `; ${r.build} ${r.device} ${r.visit} ${r.go}: ${r.failed}`).join("")}`);
for (const device of ["oldphone", "phone", "office"]) {
  for (const visit of ["first", "again"]) for (const [name, take] of Object.entries(look)) table(device, visit, name, take, ["before", "after", "sheet", "all"]);
  for (const visit of ["login", "enquire"]) for (const [name, take] of Object.entries(press)) table(device, visit, name, take, ["before", "after", "sheet", "all"]);
}
for (const [name, take] of Object.entries(look)) table("oldphone", "first", `/login ${name}`, take, ["before", "after", "sheet"], (b) => `login-${b}`);
