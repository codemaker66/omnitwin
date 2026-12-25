// The sign-in provider in trouble, by the real clock, before and after this change side by side.
//   node trouble.mjs --before=<checkout> --after=<checkout> --db=<database>
import { writeFileSync } from "node:fs";
import { args, counted, HOME, mean, sleep, start, tidy } from "./server.mjs";
const MINUTES = Number(args.minutes ?? 10), rows = [];
const LIMIT = 25_000;
async function one(name, tree, port, mood) {
  const s = await start(name, tree, port);
  // Somebody at work (7), and somebody who was here and comes back later (8). Both known, the server warm.
  await s.go("page", 7); await s.go("page", 8); await sleep(2_000); await s.go("page", 7);
  await s.tell({ mood, clear: true });
  const began = performance.now(), at = () => (performance.now() - began) / 1000;
  const work = [], back = [];
  const answers = [];
  // At work: a request every five seconds, whatever became of the last one.
  while (at() < MINUTES * 60) {
    const when = at();
    answers.push(s.ask("/auth/me", s.token(7), LIMIT).then((r) => { work.push({ when, ...r }); }));
    if (back.length === 0 && when >= 330) { back.push({}); answers.push(s.ask("/auth/me", s.token(8), LIMIT).then((r) => { back[0] = { when, ...r }; })); }
    await sleep(5_000);
  }
  const during = counted((await s.tell({})).calls);
  await s.tell({ mood: "well" });
  const well = [await s.ask("/auth/me", s.token(7), LIMIT), await s.ask("/auth/me", s.token(9), LIMIT)];
  await Promise.all(answers);
  work.sort((a, b) => a.when - b.when);
  const inn = work.filter((r) => r.status === 200), out = work.filter((r) => r.status !== 200);
  const words = Object.entries(out.reduce((all, r) => { const k = `${r.status} ${r.code}`; all[k] = (all[k] ?? 0) + 1; return all; }, {})).map(([k, c]) => `${c} x ${k}`).join(", ") || "none";
  rows.push({ mood, name, work, back, well, during });
  console.log([mood, name, `at work: let in ${inn.length} of ${work.length}`, `first not let in after ${out[0] === undefined ? "-" : `${Math.round(out[0].when)} s`}`, `wait when let in ${tidy(inn.map((r) => r.ms))} ms`,
    `wait when not ${tidy(out.map((r) => r.ms))} ms`, `told: ${words}`, `back after 5.5 min: ${back[0].status} ${back[0].code} in ${Math.round(back[0].ms)} ms`,
    `well again, next request: ${well.map((r) => `${r.status} in ${Math.round(r.ms)} ms`).join(" and ")}`, `questions a minute: keys ${mean([during.keys / MINUTES])}, person ${mean([during.person / MINUTES])}, team ${mean([during.team / MINUTES])}`].join(" | "));
  await s.stop();
}
let port = 3630; const all = [];
for (const mood of ["slow", "silent", "refusing", "patchy"]) for (const name of ["before", "after"]) { port += 1; const mine = port; all.push(one(name, args[name], mine, mood)); await sleep(4_000); }
await Promise.all(all);
writeFileSync(`${HOME}/results/trouble.json`, JSON.stringify({ taken: new Date().toISOString(), args, rows }, null, 0));
process.exit(0);
