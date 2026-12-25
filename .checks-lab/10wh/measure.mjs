//   node measure.mjs --before=<checkout> --after=<checkout> --db=<database> --large=<database> [--rounds=4] [--goes=3] [--delay=11] [--connect=37] [--until=<minutes>]
import { writeFileSync } from "node:fs";
import { args, counted, HOME, mean, sleep, start, tidy } from "./server.mjs";
const rounds = Number(args.rounds ?? 4), goes = Number(args.goes ?? 3), IDLE = 3000, stopAt = performance.now() + Number(args.until ?? 9) * 60_000;
const trees = { before: args.before, after: args.after };
const rows = []; const save = () => writeFileSync(`${HOME}/results/speed.json`, JSON.stringify({ taken: new Date().toISOString(), args, rows }, null, 0));
const note = (name, state, shape, r) => { rows.push({ name, state, shape, ...r }); };

// Beside the rest: a rest of five minutes and five seconds by the real clock, with production's own time for idle connections.
const real = (async () => {
  const pair = [await start("before", trees.before, 3625), await start("after", trees.after, 3626)];
  for (let time = 0; time < 1; time += 1) {
    for (const s of pair) await s.go("page", 30);
    await sleep(305_000);
    for (const s of pair) note(s.name, "five minutes and 5 s of rest, real clock", "page", await s.go("page", 30));
  }
  for (const s of pair) await s.stop();
})();

const STATES = {
  "at work": { shapes: ["one", "page"], prepare: async (s, m) => { await s.go("page", m); } },
  "after five minutes of rest": { shapes: ["one", "desk", "page"], prepare: async (s) => { await s.tell({ travel: 301_000 }); } },
  "after an hour of rest": { shapes: ["one", "page"], prepare: async (s) => { await s.tell({ travel: 3_601_000 }); } },
};
let n = 0;
for (let round = 1; round <= rounds && performance.now() < stopAt; round += 1) {
  const pair = [];
  for (const name of round % 2 ? ["before", "after"] : ["after", "before"]) {
    const s = await start(name, trees[name], name === "before" ? 3623 : 3624, { pool: IDLE });
    if (round % 2 === 0) await sleep(2000);
    note(name, round % 2 ? "server start, at once" : "server start, two seconds later", "page", await s.go("page", 1));
    pair.push(s);
  }
  for (const s of pair) for (let m = 2; m <= 6; m += 1) await s.go("desk", m);
  for (let g = 0; g < goes; g += 1) {
    for (const [state, { shapes, prepare }] of Object.entries(STATES)) for (const shape of shapes) {
      n += 1; const m = 2 + (n % 30);
      await Promise.all(pair.map((s) => prepare(s, m)));
      // The connections close as they do live after a minute; what is on its way is let finish.
      if (state !== "at work") await sleep(IDLE + 500);
      for (const s of n % 2 ? pair : [...pair].reverse()) note(s.name, state, shape, await s.go(shape, m));
    }
    save();
    if (performance.now() > stopAt) break;
  }
  for (const s of pair) await s.stop();
}
await real; save();

console.log("ms: middle (fastest-90th-slowest); a round trip to the database is 11 ms, a new connection 37 ms more, the provider answers in 298 and 294 ms");
console.log(["state", "what is asked", "version", "n", "the whole", "who am I", "keys asked", "person asked", "team asked", "not 200"].join(" | "));
for (const key of new Set(rows.map((r) => `${r.state}|${r.shape}`))) for (const name of ["before", "after"]) {
  const [state, shape] = key.split("|"); const own = rows.filter((r) => r.state === state && r.shape === shape && r.name === name); if (own.length === 0) continue;
  console.log([state, shape, name, own.length, tidy(own.map((r) => r.whole)), tidy(own.map((r) => r.me)), mean(own.map((r) => r.asked.keys)), mean(own.map((r) => r.asked.person)), mean(own.map((r) => r.asked.team)), own.reduce((a, r) => a + r.refused, 0)].join(" | "));
}

// --- A server start with twenty people coming at one moment ---
console.log("\ntwenty people at one moment, who am I | when | version | n | middle | slowest | questions to the provider: keys, person, team | not 200");
const crowd = [];
for (let round = 0; round < 6; round += 1) for (const name of round % 2 ? ["before", "after"] : ["after", "before"]) {
  const s = await start(name, trees[name], name === "before" ? 3627 : 3628);
  const later = round >= 3; if (later) await sleep(2000);
  await s.tell({ clear: !later });
  const seenBefore = counted((await s.tell({})).calls);
  const all = await Promise.all(Array.from({ length: 20 }, (_, i) => s.ask("/auth/me", s.token(1 + i))));
  const seen = counted((await s.tell({})).calls);
  crowd.push({ name, later, all: all.map((x) => x.ms), bad: all.filter((x) => x.status !== 200).length, asked: later ? { keys: seen.keys - seenBefore.keys, person: seen.person - seenBefore.person, team: seen.team - seenBefore.team } : seen });
  await s.stop();
}
for (const later of [false, true]) for (const name of ["before", "after"]) {
  const own = crowd.filter((c) => c.name === name && c.later === later);
  console.log(["twenty at once", later ? "two seconds after the start" : "at the start", name, own.length, tidy(own.flatMap((c) => c.all)), tidy(own.map((c) => Math.max(...c.all))),
    ["keys", "person", "team"].map((k) => mean(own.map((c) => c.asked[k]))).join(", "), own.reduce((a, c) => a + c.bad, 0)].join(" | "));
}

// --- A team of five hundred: what the looks cost, and what a request feels while one is under way ---
for (const [db, people] of [[args.db, "forty and the small venue's own"], [args.large, "five hundred"]]) {
  const s = await start("after", trees.after, 3629, { db });
  await sleep(6000);
  await s.tell({ heap: true }); const first = await s.tell({ clear: true, heap: true });
  const LOOKS = 40;
  for (let i = 0; i < LOOKS; i += 1) await s.tell({ travel: 30_000 });
  const last = await s.tell({}); const end = await s.tell({ heap: true });
  const cpu = (last.cpu.user + last.cpu.system - first.cpu.user - first.cpu.system) / 1000 / LOOKS;
  const asked = counted(last.calls);
  await s.go("one", 7);
  const beside = []; for (let i = 0; i < 20; i += 1) { const going = s.tell({ travel: 30_000 }); await sleep(5 + i * 3); beside.push((await s.ask("/auth/me", s.token(7))).ms); await going; }
  const alone = []; for (let i = 0; i < 20; i += 1) alone.push((await s.ask("/auth/me", s.token(7))).ms);
  console.log(`\na team of ${people}: a look asks the provider ${mean([asked.keys / LOOKS])} time for the keys and ${mean([asked.team / LOOKS])} for the team, and takes ${mean([cpu])} ms of the processor; memory in use after ${LOOKS} looks ${mean([(end.heap - first.heap) / 1024 / 1024])} MB more; who am I beside a look ${tidy(beside)} ms, alone ${tidy(alone)} ms`);
  await s.stop();
}
process.exit(0);
