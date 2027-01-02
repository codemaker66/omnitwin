// pages.mjs : the browser tests of pages.json as they were before this change (from a public commit) and as they are after it, on the built site and without a
// second try ("only": further words for Playwright, such as -g); then once more with each mistake in the product. Says the cases that only one form has and who notices the mistake. Nothing stays changed.
import { spawnSync } from "node:child_process"; import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"; import { basename, join } from "node:path";
const ROOT = process.cwd(), WEB = join(ROOT, "packages", "web"), OUT = `${process.env.LAB_OUT}/pages`; mkdirSync(OUT, { recursive: true });
const { before, specs, faults, only = [] } = JSON.parse(readFileSync(".checks-lab/pages.json", "utf8"));
const git = (...a) => { const r = spawnSync("git", a, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 }); if (r.status !== 0) throw new Error(`git ${a[0]}: ${r.stderr}`); return r.stdout; };
git("fetch", "--quiet", "--depth=1", "origin", before);
const after = Object.fromEntries(specs.map((s) => [s, readFileSync(join(WEB, "e2e", s), "utf8")])), old = Object.fromEntries(specs.map((s) => [s, git("show", `${before}:packages/web/e2e/${s}`)]));
const began = Date.now(), at = () => `${Math.round((Date.now() - began) / 1000)} s`; let bad = 0;
function build(name) {
  const r = spawnSync("pnpm", ["--filter", "@omnitwin/web", "exec", "vite", "build", "--config", "e2e/vite.built.config.ts", "--mode", "development"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 });
  console.log(`site "${name}": built, exit ${r.status} (${at()})`); if (r.status !== 0) console.log(`${r.stdout}${r.stderr}`.slice(-1500)); return r.status === 0;
}
function play(form, name, which = [...specs, ...only]) {
  for (const s of specs) writeFileSync(join(WEB, "e2e", s), (form === "before" ? old : after)[s]);
  rmSync(join(WEB, "playwright-report"), { recursive: true, force: true });
  const r = spawnSync("timeout", ["-k", "10", "900", "xvfb-run", "--auto-servernum", "pnpm", "--filter", "@omnitwin/web", "e2e", ...which, "--retries=0", "--global-timeout=840000", "--update-snapshots=none"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28, env: { ...process.env, E2E_WEB_SERVER: "built", E2E_WARM_UP: "1" } });
  for (const s of specs) writeFileSync(join(WEB, "e2e", s), after[s]);
  writeFileSync(join(OUT, `${name}-${form}.log`), `${r.stdout}${r.stderr}`);
  const p = join(WEB, "playwright-report", "results.json"); if (!existsSync(p)) { console.log(`   ${form}: NO ANSWER (exit ${r.status}) ${`${r.stdout}${r.stderr}`.slice(-900)}`); return null; }
  const j = JSON.parse(readFileSync(p, "utf8")); writeFileSync(join(OUT, `${name}-${form}.json`), JSON.stringify(j));
  const cases = [], walk = (x, path) => {
    for (const s of x.suites ?? []) walk(s, s.title && s.title !== basename(s.file ?? "") ? [...path, s.title] : path);
    for (const s of x.specs ?? []) for (const t of s.tests) { const last = t.results.at(-1); cases.push({ name: [basename(s.file), ...path, s.title].join(" > "), status: last?.status ?? "not played", says: (last?.error?.message ?? "").replace(/\u001b\[[0-9;]*m/gu, "").split("\n").filter((l) => l.trim() !== "").slice(0, 2).join(" ").slice(0, 220) }); }
  };
  walk(j, []);
  if (name === "as-it-is" && existsSync(join(WEB, "test-results")) && cases.some((c) => c.status !== "passed" && c.status !== "skipped")) cpSync(join(WEB, "test-results"), join(OUT, `failed-${name}-${form}`), { recursive: true });
  rmSync(join(WEB, "test-results"), { recursive: true, force: true }); return cases;
}
const red = (cases) => cases.filter((c) => !["passed", "skipped"].includes(c.status)), names = (cases) => cases.map((c) => c.name);
if (!build("as it is")) process.exit(1);
const now = play("after", "as-it-is"), was = play("before", "as-it-is");
if (now === null || was === null) process.exit(1);
for (const s of specs) console.log(`${s}: before ${was.filter((c) => c.name.startsWith(`${s} `)).length} cases, after ${now.filter((c) => c.name.startsWith(`${s} `)).length}`);
console.log(`${red(now).length + red(was).length === 0 && now.length > 0 ? "CLEAN" : "NOT CLEAN"}: before ${was.length - red(was).length} of ${was.length} not red, after ${now.length - red(now).length} of ${now.length} (${at()})`);
for (const name of names(was)) if (!names(now).includes(name)) console.log(`   only before: ${name}`); for (const name of names(now)) if (!names(was).includes(name)) console.log(`   only after: ${name}`);
if (red(now).length + red(was).length > 0) { bad += 1; for (const [form, cases] of [["before", was], ["after", now]]) for (const c of red(cases)) console.log(`   ${form} ${c.status}: ${c.name}: ${c.says}`); }
for (const [i, f] of faults.entries()) {
  const p = join(ROOT, f.file), text = readFileSync(p, "utf8"); if (text.split(f.from).length !== 2) { bad += 1; console.log(`NOT PLANTED ${f.name}`); continue; }
  let a = null, b = null; try { writeFileSync(p, text.replace(f.from, () => f.to)); if (build(f.name)) { a = play("after", `mistake-${i + 1}`, f.specs); b = play("before", `mistake-${i + 1}`, f.specs); } } finally { writeFileSync(p, text); }
  if (a === null || b === null) { bad += 1; console.log(`NO ANSWER ${f.name}`); continue; }
  const ra = red(a), rb = red(b), verdict = ra.length > 0 && rb.length > 0 ? "BOTH" : ra.length > 0 ? "ONLY NOW" : rb.length > 0 ? "LOST" : "NEITHER"; if (verdict === "LOST" || verdict === "NEITHER") bad += 1;
  console.log(`${verdict} | ${f.name} | red: before ${rb.length}, after ${ra.length} (${at()})`);
  for (const c of ra) console.log(`   after: ${c.name}: ${c.says}`); for (const c of rb) console.log(`   before: ${c.name}: ${c.says}`);
}
console.log(`${faults.length} mistakes, ${bad} to look at; changed in the tree: ${git("status", "--porcelain", "--", "packages").trim() || "nothing"} (${at()})`); process.exit(bad ? 1 : 0);
