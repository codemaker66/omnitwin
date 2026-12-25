// The live connection: what 1, 50 and 500 open ones cost while nothing happens, when all come back at once, and when somebody saves.
//   node live.mjs --port=3624 --db=tenx_server_w --label=live --n=50 [--seconds=62] [--present=false]
import { writeFileSync } from "node:fs";
import { RESULTS, V, args, ask, at, database, door, everything, middle, port, r1, rest } from "./paths.mjs";
const db = await database(args.db);
const { team } = await everything(db);
const n = Number(args.n ?? 1); const present = args.present !== "false";
const token = (i) => JSON.stringify({ id: team[i % team.length], role: "admin", platformRole: "none", venueId: V });
let bytes = 0; let frames = 0; const events = [];
const screens = [];
const joinOne = (i) => new Promise((done, failed) => {
  const s = new WebSocket(`ws://127.0.0.1:${port}/ws/diary`, { headers: { "x-forwarded-for": `10.200.${i >> 8}.${i & 255}` } });
  const began = performance.now();
  s.addEventListener("open", () => s.send(JSON.stringify({ type: "auth", token: token(i), presence: present, device: "desk" })));
  s.addEventListener("error", () => failed(new Error("the line broke")));
  s.addEventListener("message", ({ data }) => {
    bytes += data.length; frames += 1; const m = JSON.parse(data);
    if (m.type === "ping") s.send('{"type":"ping"}');
    if (m.type === "diary.event") events.push(performance.now());
    if (m.type === "conversation.caughtUp") done(performance.now() - began);
  });
  screens.push(s);
});
const memory0 = (await door("/gc")).memory;
await door("/window"); let began = performance.now();
const joins = await Promise.all(Array.from({ length: n }, (_, i) => joinOne(i)));
const w1 = await door("/window/end"); const joined = { allMs: r1(performance.now() - began), middle: r1(middle(joins)), worst: r1(Math.max(...joins)), cpuMs: r1(w1.cpuMs), blockMs: w1.loopMaxMs, sentMB: r1(bytes / 1048576), frames };
await rest(1500); const memory1 = (await door("/gc")).memory;
bytes = 0; frames = 0; await door("/window"); await rest(Number(args.seconds ?? 62) * 1000);
const w2 = await door("/window/end"); const idle = { cpuMsAMinute: r1(w2.cpuMs * 60_000 / w2.wallMs), blockMs: w2.loopMaxMs, kBAMinute: r1(bytes / 1024 * 60_000 / w2.wallMs), frames };
// Somebody saves: one held date is given another title, six times over; each time every screen is told, and (as the Diary does) each screen reads its week again.
const booking = (await db.query(`SELECT id FROM bookings WHERE venue_id = '${V}' AND kind = 'hold' AND status = 'active' AND deleted_at IS NULL AND starts_at > now() + interval '3 days' LIMIT 1`)).rows[0];
let save = null;
if (booking !== undefined) {
  const told = []; const answers = []; await door("/window");
  for (let i = 0; i < 6; i += 1) {
    events.length = 0; const t = performance.now();
    const a = await ask({ path: `/bookings/${booking.id}`, as: "admin" }, team, { method: "PATCH", body: JSON.stringify({ title: `Made up ${i}` }), unpack: true });
    if (a.status !== 200) { console.log(`the save was answered ${a.status} ${a.body.toString("utf8").slice(0, 200)}`); break; }
    answers.push(a.ms); for (let k = 0; k < 400 && events.length < n; k += 1) await rest(5);
    told.push(events.length === n ? Math.max(...events) - t : NaN);
  }
  const w3 = await door("/window/end"); save = { saves: answers.length, answerMs: r1(middle(answers)), lastScreenToldMs: r1(middle(told)), cpuMsASave: r1(w3.cpuMs / Math.max(1, answers.length)), blockMs: w3.loopMaxMs };
  // And all of them read the week again at that moment.
  const from = new Date(Date.now() - 86_400_000).toISOString(); const to = new Date(Date.now() + 6 * 86_400_000).toISOString();
  const row = { path: `/calendar?${new URLSearchParams({ venueId: V, from, to })}`, as: "admin" };
  for (let i = 0; i < 5; i += 1) await ask(row, team);
  const alone = []; for (let i = 0; i < 5; i += 1) alone.push((await ask(row, team)).ms);
  await door("/window"); began = performance.now();
  const all = await Promise.all(Array.from({ length: n }, () => ask(row, team).catch(() => ({ status: 0, ms: 60_000 }))));
  const w4 = await door("/window/end");
  save.readAgain = { alone: r1(middle(alone)), middle: r1(middle(all.map((a) => a.ms))), last: r1(Math.max(...all.map((a) => a.ms))), notAnswered: all.filter((a) => a.status !== 200).length, cpuMs: r1(w4.cpuMs), blockMs: w4.loopMaxMs };
}
const result = { n, present, joined, idle, save, memoryMB: { before: memory0.rss, with: memory1.rss, inUseBefore: memory0.heapUsed, inUse: memory1.heapUsed } };
console.log(JSON.stringify(result)); void at;
writeFileSync(`${RESULTS}/live-${args.label ?? "run"}-${n}${present ? "" : "-listen"}.json`, JSON.stringify(result, null, 1));
for (const s of screens) s.close();
await rest(500); await db.end(); process.exit(0);
