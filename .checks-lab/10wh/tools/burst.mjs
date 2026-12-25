// Two hundred people in the same second.  node burst.mjs --port=3624 --db=tenx_busy --label=burst [--people=200] [--within=1000]
import { writeFileSync } from "node:fs";
import { RESULTS, args, ask, at, database, door, everything, middle, r1, rest } from "./paths.mjs";
const db = await database(args.db);
const { list, team } = await everything(db);
const by = (name) => list.find((r) => r.name === name);
const plans = (await db.query("SELECT id FROM configurations WHERE is_public_preview AND deleted_at IS NULL LIMIT 200")).rows.map((r) => r.id);
const people = Number(args.people ?? 200); const within = Number(args.within ?? 1000);
const visits = {
  "a visitor: venue, rooms and own plan": (i) => [by("public: venue"), by("public: rooms"), { name: "plan", path: `/public/configurations/${plans[i % plans.length]}`, as: null }],
  "a visitor: the plan of 250 pieces": () => [by("public: venue"), by("public: rooms"), by("public: plan")],
  "a visitor: the plan as a PDF": () => [by("public: plan PDF")],
  "staff: the event sheet as a PDF": () => [by("event sheet PDF")],
  "staff: the enquiries desk": () => [by("who am I"), by("venue"), by("enquiries, first page"), by("reply alarm"), by("notices, unread"), by("to acknowledge")],
  "staff: the diary": () => [by("who am I"), by("diary, a week"), by("notices, unread"), by("requests")],
};
const out = [];
for (const [name, visit] of Object.entries(visits)) {
  if (args.only !== undefined && !args.only.split("|").some((w) => name.includes(w))) continue;
  for (let i = 0; i < 6; i += 1) await Promise.all(visit(i).map((row) => ask(row, team)));
  const alone = []; for (let i = 0; i < 5; i += 1) { const t = performance.now(); await Promise.all(visit(i).map((row) => ask(row, team))); alone.push(performance.now() - t); }
  await door("/window"); await door("/peak"); const began = performance.now(); const statuses = {};
  // Meanwhile somebody asks only whether the server lives: this is how long everybody else waits for the processor.
  let on = true; const alive = []; const pulse = (async () => { while (on) { alive.push((await ask({ path: "/health/live", as: null }, team)).ms); await rest(10); } })();
  const waits = await Promise.all(Array.from({ length: people }, async (_, i) => {
    await rest(within * i / people); const t = performance.now();
    const answers = await Promise.all(visit(i).map((row) => ask(row, team).catch(() => ({ status: "none" })))); for (const a of answers) statuses[a.status] = (statuses[a.status] ?? 0) + 1;
    return performance.now() - t;
  }));
  const whole = performance.now() - began; on = false; await pulse; const w = await door("/window/end"); const p = await door("/peak/end");
  const row = { name, people, alone: r1(middle(alone)), middle: r1(middle(waits)), slow: r1(at(waits, 0.9)), last: r1(Math.max(...waits)), wholeMs: r1(whole), statuses, cpuMs: r1(w.cpuMs), busy: r1(100 * w.loopBusyMs / w.wallMs), blockMs: w.loopMaxMs, aliveWorst: r1(Math.max(...alive)), peakMb: p.peakMb };
  out.push(row); console.log(JSON.stringify(row)); await rest(1500);
}
writeFileSync(`${RESULTS}/burst-${args.label ?? "run"}.json`, JSON.stringify(out, null, 1));
await db.end(); process.exit(0);
