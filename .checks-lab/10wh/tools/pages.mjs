// What a person meets just after a restart: the requests that a page makes, first time in a fresh process and again, over the live distance to the database.
//   node pages.mjs --db=tenx_busy --goes=5 --label=pages [--used=8: the page has been opened that often before the rest] [--warm=<file to write>] [--rest=1000: how long the server keeps an unused connection; it rests that long before the first opening] --api="node --conditions=omnitwin-dist api.mjs --root=/app" [--extra="--warm"] 
// Each go: a new process; the page's requests as the browser sends them (who am I, then the rest at once), five openings of the page one after another.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { RESULTS, V, args, asAdmin, ask, database, door, everything, middle, port, r1, rest } from "./paths.mjs";
const db = await database(args.db);
const { list, team, x } = await everything(db);
const by = (name) => { const row = list.find((r) => r.name === name); if (row === undefined) throw new Error(`no address named ${name}`); return row; };
const summaries = (await db.query(`SELECT DISTINCT ON (l.event_id) l.configuration_id AS id FROM event_configuration_links l JOIN bookings b ON b.event_id = l.event_id WHERE b.venue_id = '${V}' LIMIT 6`)).rows.map((r) => ({ name: "sheet line", path: `/hallkeeper/${r.id}/summary`, as: "admin" }));
const pages = {
  "enquiries desk": ["who am I", ["venue", "enquiries, first page", "reply alarm", "notices, unread", "to acknowledge"]],
  "pipeline": ["who am I", ["pipeline", "pipeline value", "notices, unread"]],
  "diary": ["who am I", ["diary, a month", "notices, unread", "requests"]],
  "day board": ["who am I", ["diary, a week", "observations", "requests", summaries]],
  "client file": ["who am I", ["client file", "notices, unread"]],
  "event sheet PDF": ["who am I", ["event sheet PDF"]],
  "a visitor's plan": [null, ["public: plan", "public: venue", "public: rooms"]],
};
// An address that does not answer 200 on this made-up venue is left out, and said.
const pagesOf = Object.fromEntries(Object.entries(pages).map(([name, [first, others]]) => [name, [first === null ? null : by(first), others.flatMap((n) => (typeof n === "string" ? [by(n)] : n))]]));
if (args.warm !== undefined) writeFileSync(args.warm, JSON.stringify([...new Map(Object.values(pagesOf).flatMap(([first, others]) => [...(first === null ? [] : [first]), ...others]).map((row, i) => [row.path, { path: row.path, headers: { "x-forwarded-for": `10.9.9.${i}`, ...(row.as === "admin" ? asAdmin(team, i) : {}) } }])).values()]));
const refused = new Map();
const open = async ([first, others]) => {
  const began = performance.now();
  if (first !== null) { const a = await ask(first, team); if (a.status !== 200) refused.set(first.name, a.status); }
  await Promise.all(others.map(async (row) => { const a = await ask(row, team); if (a.status !== 200) refused.set(row.name, a.status); }));
  return performance.now() - began;
};
const all = {};
for (let go = 0; go < Number(args.goes ?? 5); go += 1) {
  for (const [name, page] of Object.entries(pagesOf)) {
    if (args.only !== undefined && !args.only.split("|").some((w) => name.includes(w))) continue;
    const [command, ...rest1] = args.api.split(" ");
    const child = spawn(command, [...rest1, `--db=${args.db}`, `--port=${port}`, ...(args.warm === undefined ? [] : [`--warm=${args.warm}`]), ...(args.rest === undefined ? [] : [`--rest=${args.rest}`]), ...(args.extra === undefined ? [] : args.extra.split(" "))], { stdio: ["ignore", "pipe", "inherit"] });
    let said = ""; child.stdout.on("data", (c) => { said += c; });
    for (let i = 0; i < 1200 && !said.includes('"ready":true'); i += 1) await rest(50);
    if (!said.includes('"ready":true')) { console.log(`the server did not start: ${said}`); process.exit(1); }
    await ask({ path: "/health/ready", as: null }, team); // as the platform asks before it sends anybody
    for (let i = 0; i < Number(args.used ?? 0); i += 1) await open(page); // the code is warm: what is left is the quiet while alone
    if (args.rest !== undefined) await rest(Number(args.rest) + 300); // nobody comes for a while, and the connections are closed
    const times = []; let block = 0; let cpu = 0;
    for (let i = 0; i < 6; i += 1) { await door("/window"); times.push(await open(page)); const w = await door("/window/end"); if (i === 0) { block = w.loopMaxMs; cpu = w.cpuMs; } }
    (all[name] ??= []).push({ times: times.map(r1), block, cpu: r1(cpu) });
    await new Promise((done) => { child.on("exit", done); child.kill("SIGTERM"); });
  }
}
for (const [name, goes] of Object.entries(all)) {
  const nth = (i) => goes.map((g) => g.times[i]);
  console.log(`${name.padEnd(18)} first ${String(middle(nth(0))).padStart(7)} ms (worst ${Math.max(...nth(0))}) | second ${String(middle(nth(1))).padStart(6)} | sixth ${String(middle(nth(5))).padStart(6)} | first go: longest block ${middle(goes.map((g) => g.block))} ms, processor ${middle(goes.map((g) => g.cpu))} ms`);
}
writeFileSync(`${RESULTS}/pages-${args.label ?? "run"}.json`, JSON.stringify(all, null, 1));
if (refused.size > 0) console.log(`not answered 200: ${JSON.stringify([...refused])}`);
void x;
await db.end(); process.exit(0);
