// A venue's whole office on its live pages, without browsers: 20 computers with the Diary, the Day Board and the enquiries desk open on each.
// 10x win hunt, part background, 24 Dec 2026.
//   node crowd.mjs --db=tenx_... --port=3629 [--computers=20] [--steps=quiet,edit,release,away] [--quiet=120] [--clients=today|spread|asleep|both] [--delay=11] [--tokens=computer|tab] [--label=x] [--one-tab]
// It starts the API itself (stack.mjs, from TENX_TREE), stands a plain line in front of it (port + 10) that can be cut, and swaps the API behind it as a release does.
// Every page follows the rules of the page's own code (addresses and waits taken from packages/web/src at the measured version, checked against a real browser's list).
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { Agent, request as httpRequest } from "node:http";
import { connect, createServer } from "node:net";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { pathToFileURL } from "node:url";

const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.length === 0 ? "yes" : v.join("=")]; }));
const HOME = (process.env.TENX_HOME ?? join(import.meta.dirname, "..")).replaceAll("\\", "/");
const TREE = (process.env.TENX_TREE ?? `${HOME}/wt/base`).replaceAll("\\", "/");
process.argv.length = 2; // token.mjs makes a token of its own when it finds words behind its name
const { tokenFor } = await import(pathToFileURL(`${HOME}/bench/token.mjs`).href);
const need = createRequire(`${TREE}/packages/api/package.json`);
const { Client } = need("pg");
const WebSocket = createRequire(need.resolve("@fastify/websocket"))("ws");
const base = Number(args.port ?? 3629);
const front = base + 10;
const N = Number(args.computers ?? 20);
const clients = args.clients ?? "today";
const spread = clients === "spread" || clients === "both";
const asleep = clients === "asleep" || clients === "both";
const V = "7a000000-0000-4000-8000-000000000001";
const OUT = args.out ?? join(import.meta.dirname, "results");
mkdirSync(OUT, { recursive: true });
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const say = (words) => { console.log(`[${new Date().toISOString().slice(11, 19)}] ${words}`); };

const db = new Client({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55631/${args.db}`, application_name: "watcher" });
await db.connect();
const rows = async (sql, values) => (await db.query(sql, values)).rows;

// --- The API, and the line in front of it -----------------------------------------------------------------------------
let target = 0;
const open = new Set();
createServer((client) => {
  client.setNoDelay(true);
  client.on("error", () => undefined);
  if (target === 0) { client.destroy(); return; }
  const server = connect(target, "127.0.0.1");
  server.setNoDelay(true);
  const end = () => { open.delete(client); client.destroy(); server.destroy(); };
  server.on("error", end); client.on("close", end); server.on("close", end);
  client.pipe(server); server.pipe(client);
  open.add(client);
}).listen(front, "127.0.0.1");
async function api(port) {
  const child = spawn(process.execPath, ["--import", "tsx", `${HOME}/bench/stack.mjs`, `--db=${args.db}`, `--port=${port}`, "--clerk=298,294", "--prod-pool", ...(args.delay ? [`--delay=${args.delay}`, "--connect=90"] : [])], { cwd: `${TREE}/packages/api`, stdio: ["ignore", "pipe", "pipe"] });
  let words = "";
  await new Promise((ok, no) => { child.stdout.on("data", (d) => { words += d; if (words.includes('"ready":true')) ok(); }); child.stderr.on("data", (d) => { words += d; }); child.on("exit", () => no(new Error(words.slice(-800)))); });
  child.stdout.removeAllListeners("data"); child.stdout.resume();
  return { child, port, side: async () => (await fetch(`http://127.0.0.1:${port + 3000}/`)).json(), stop: () => { child.kill("SIGKILL"); } };
}

// --- One office behind one address -------------------------------------------------------------------------------------
const told = new Set();
let log = [];
let frames = { in: 0, out: 0, inBytes: 0, opened: 0, refused: 0, presence: 0 };
let office = null; // the shared address once the pages stand
const ask = (tab, path, { method = "GET", body, token, address, headers = {} } = {}) => new Promise((done) => {
  const started = performance.now();
  const row = { at: Date.now(), who: tab?.name ?? "someone", kind: tab?.kind, method, path: path.split("?")[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gu, ":id") };
  const r = httpRequest({ host: "127.0.0.1", port: front, method, path, agent: tab?.agent, headers: { authorization: `Bearer ${token ?? tab.token()}`, "accept-encoding": "br", "x-forwarded-for": address ?? office ?? tab.computer.own, ...(body ? { "content-type": "application/json" } : {}), ...headers } }, (answer) => {
    const parts = []; answer.on("data", (c) => parts.push(c));
    answer.on("end", () => { const b = Buffer.concat(parts); Object.assign(row, { status: answer.statusCode, bytes: b.length, ms: Math.round(performance.now() - started), left: answer.headers["x-ratelimit-remaining"] }); log.push(row); if (answer.statusCode !== 200 && answer.statusCode !== 429 && !told.has(row.path)) { told.add(row.path); say(`${row.method} ${path.slice(0, 90)} answered ${answer.statusCode}: ${(answer.headers["content-encoding"] === "br" ? brotliDecompressSync(b) : b).toString().slice(0, 400)}`); } done({ ...row, body: b, headers: answer.headers }); });
    answer.on("error", () => { row.status = 0; log.push(row); done(row); });
  });
  r.on("error", () => { row.status = 0; row.ms = Math.round(performance.now() - started); log.push(row); done(row); });
  r.end(body ? JSON.stringify(body) : undefined);
});

const day = (n) => new Date(Date.now() + n * 86_400_000);
const monday = (() => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d; })();
const span = (from, to) => new URLSearchParams({ venueId: V, from: from.toISOString(), to: to.toISOString() }).toString();
const plus = (d, n) => new Date(d.getTime() + n * 86_400_000);
const today = new Date(); today.setUTCHours(4, 0, 0, 0);
const week = `/calendar?${span(monday, plus(monday, 7))}`;
const neighbours = [`/calendar?${span(plus(monday, 7), plus(monday, 14))}`, `/calendar?${span(plus(monday, -7), monday)}`];
const board = `/calendar?${span(today, plus(today, 1))}`;
const iso = (d) => encodeURIComponent(d.toISOString());
const eventsToday = (await rows(`SELECT DISTINCT event_id FROM bookings WHERE venue_id = $1 AND event_id IS NOT NULL AND starts_at < $3 AND ends_at > $2 AND event_id::text ~ '^.{14}[1-8].{4}[89ab]' LIMIT 100`, [V, today, plus(today, 1)])).map((r) => r.event_id);
const floor = `/events/awaiting-acknowledgement?eventIds=${eventsToday.join(",")}&from=${iso(today)}&to=${iso(plus(today, 1))}`;
const suppliers = `/venues/${V}/supplier-arrivals?from=${iso(today)}&to=${iso(plus(today, 1))}`;
const checks = `/venues/${V}/building-checks?day=${today.toISOString().slice(0, 10)}`;
const rota = `/venues/${V}/rota/week?start=${monday.toISOString().slice(0, 10)}&view=floor`;
const requests = `/venues/${V}/requests?status=open&limit=200`;
const observations = `/venues/${V}/observations?from=${iso(today)}&to=${iso(plus(today, 1))}`;
const tray = `/enquiries?states=submitted%2Cunder_review&order=created_desc&venueId=${V}&limit=51`;

class Computer {
  constructor(n) { this.n = n; this.own = `198.51.100.${n}`; this.held = null; }
  /** The sign-in library keeps a token of 60 s and makes the next one a little before it ends; one for the whole computer, the kindest reading. */
  token(tab) {
    const at = args.tokens === "tab" ? tab : this;
    if (at.held == null || Date.now() - at.held.at > 50_000) at.held = { at: Date.now(), token: tokenFor(at.key ?? base, 1, this.n, { seconds: 60 }) };
    return at.held.token;
  }
}
const backoff = (attempt) => Math.min(1000 * 2 ** Math.min(attempt, 30), 30_000);
class Live {
  constructor(tab, auth, onHello, onFrame) { Object.assign(this, { tab, auth, onHello, onFrame, attempt: 0, had: false }); this.connect(); }
  connect() {
    if (this.tab.closed) return;
    const ws = new WebSocket(`ws://127.0.0.1:${front}/ws/diary`, { headers: { "x-forwarded-for": office ?? this.tab.computer.own }, perMessageDeflate: false });
    this.ws = ws;
    frames.opened += 1;
    ws.on("unexpected-response", (_r, answer) => { log.push({ at: Date.now(), who: this.tab.name, kind: this.tab.kind, method: "LIVE", path: "/ws/diary", status: answer.statusCode, bytes: 0 }); frames.refused += 1; answer.resume(); ws.terminate(); });
    ws.on("open", () => { log.push({ at: Date.now(), who: this.tab.name, kind: this.tab.kind, method: "LIVE", path: "/ws/diary", status: 101, bytes: 0 }); this.tell({ type: "auth", token: this.tab.token(), ...this.auth }); this.beat = setInterval(() => this.tell({ type: "ping" }), 15_000); });
    ws.on("message", (raw) => {
      frames.in += 1; frames.inBytes += raw.length;
      const m = JSON.parse(raw.toString());
      if (m.type === "ping") this.tell({ type: "ping" });
      else if (m.type === "presence") frames.presence += 1;
      else if (m.type === "hello") { this.attempt = 0; const again = this.had; this.had = true; this.onHello(again); }
      else if (m.type === "error") ws.close();
      else this.onFrame(m);
    });
    ws.on("error", () => { ws.terminate(); });
    ws.on("close", () => {
      clearInterval(this.beat);
      if (this.tab.closed) return;
      const usual = backoff(this.attempt); this.attempt += 1;
      // With the change: anywhere between half and one and a half of the usual wait, and the first wait anywhere in ten seconds.
      const pause = !spread ? usual : this.attempt === 1 ? 1000 + Math.random() * 9000 : usual * (0.5 + Math.random());
      setTimeout(() => this.connect(), pause);
    });
  }
  tell(m) { if (this.ws.readyState === 1) { frames.out += 1; this.ws.send(JSON.stringify(m)); } }
}
class Tab {
  constructor(computer, kind, front) {
    Object.assign(this, { computer, kind, front, name: `${kind} ${computer.n}`, agent: new Agent({ keepAlive: true, maxSockets: 32 }), rotaAt: 0, stale: false });
  }
  token() { return this.computer.token(this); }
  /** With the change: a page nobody looks at remembers that it is behind and reads once when looked at. */
  sleeps() { if (asleep && !this.front) { this.stale = true; return true; } return false; }
  start() {
    const bell = () => { if (this.sleeps()) return; void ask(this, "/notifications/unread-count"); void ask(this, "/notifications?status=unread&limit=12"); };
    if (this.kind === "diary") {
      const read = async (withTray) => {
        if (this.sleeps()) return;
        if (withTray) void ask(this, tray);
        const mine = this.turn = (this.turn ?? 0) + 1;
        const a = await ask(this, week);
        if (a.status !== 200) { this.behind = a.status; return; }
        this.behind = undefined;
        clearTimeout(this.calm);
        this.calm = setTimeout(() => { if (mine === this.turn) for (const n of neighbours) void ask(this, n); }, 5000);
      };
      new Live(this, { device: "desk" }, (again) => { void read(again); }, (m) => { if (m.type === "diary.event") { if (this.due) return; this.due = setTimeout(() => { this.due = undefined; void read(true); }, 400); } });
      new Live(this, { presence: false }, bell, () => undefined);
    } else if (this.kind === "dayboard") {
      const read = async () => {
        if (this.sleeps()) return;
        const a = await ask(this, board);
        if (a.status !== 200) { this.behind = a.status; return; }
        this.behind = undefined;
        void ask(this, floor); void ask(this, suppliers);
        if (Date.now() - this.rotaAt > 300_000) { this.rotaAt = Date.now(); void ask(this, rota); }
      };
      new Live(this, { device: "desk" }, () => { void read(); }, (m) => { if (m.type === "diary.event") void read(); });
      new Live(this, { presence: false }, () => { bell(); if (this.sleeps()) return; setTimeout(() => void ask(this, requests), 250); void ask(this, observations); }, () => undefined);
      const poll = () => { if (this.front) { void ask(this, floor); void ask(this, suppliers); void ask(this, checks); } };
      setTimeout(() => { poll(); setInterval(poll, 60_000); }, 30_000 + Math.random() * 60_000);
      setInterval(() => { if (Date.now() - this.rotaAt > 300_000 && !this.sleeps()) { this.rotaAt = Date.now(); void ask(this, rota); } }, 60_000);
    } else {
      new Live(this, { presence: false }, bell, () => undefined);
    }
  }
}

// --- Counting ----------------------------------------------------------------------------------------------------------
let server = await api(base);
target = base;
await db.query("CREATE EXTENSION IF NOT EXISTS pg_stat_statements");
const statements = async () => { const [r] = await rows(`SELECT COALESCE(SUM(calls),0)::bigint AS n, COALESCE(SUM(total_exec_time),0) AS ms FROM pg_stat_statements WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database()) AND query NOT LIKE '%pg_stat_statements%'`); return { n: Number(r.n), ms: Number(r.ms) }; };
const record = { args, tree: TREE.split("/").at(-1), steps: {} };
async function step(name, seconds, act) {
  log = []; frames = { in: 0, out: 0, inBytes: 0, opened: 0, refused: 0, presence: 0 };
  const s0 = await statements(); let c0 = await server.side(); const from = Date.now();
  const extra = act ? await act() : {};
  if (extra?.fresh) c0 = { cpu: { user: 0, system: 0 }, seen: { jwks: 0, user: 0 } };
  await wait(seconds * 1000 - (Date.now() - from));
  const s1 = await statements(); const c1 = target === 0 ? c0 : await server.side();
  const http = log.filter((l) => l.method !== "LIVE" && l.who !== "someone");
  const bad = http.filter((l) => l.status === 429); const secs = (Date.now() - from) / 1000;
  const by = {}; for (const l of log.filter((x) => x.who !== "someone")) { const k = `${l.kind} ${l.method} ${l.path}`; by[k] ??= { n: 0, refused: 0, bytes: 0 }; by[k].n += 1; by[k].bytes += l.bytes ?? 0; if (l.status === 429 || l.status >= 500 || l.status === 0) by[k].refused += 1; }
  const oks = http.filter((l) => l.status === 200).map((l) => l.ms).sort((a, b) => a - b);
  const last = Math.max(0, ...log.filter((l) => l.status === 200 && l.who !== "someone").map((l) => l.at + l.ms - from));
  const tabs = all.filter((t) => t.behind !== undefined);
  const out = { seconds: Math.round(secs), asks: http.length, asksFirst2s: http.filter((l) => l.at - from - (extra?.after ?? 0) < 2000).length, refused429: bad.length, liveTries: log.filter((l) => l.method === "LIVE").length, liveOpened: log.filter((l) => l.method === "LIVE" && l.status === 101).length, liveRefused: frames.refused, liveAttempts: frames.opened, kB: Math.round(http.reduce((a, l) => a + (l.bytes ?? 0), 0) / 1024), framesToPages: frames.in, framesFromPages: frames.out, presenceFrames: frames.presence, frameKB: Math.round(frames.inBytes / 1024), statements: s1.n - s0.n, databaseMs: Math.round(s1.ms - s0.ms), apiCpuMs: Math.round((c1.cpu.user + c1.cpu.system - c0.cpu.user - c0.cpu.system) / 1000), toSignInProvider: { keys: c1.seen.jwks - c0.seen.jwks, people: c1.seen.user - c0.seen.user },
    answerMs: { middle: oks[Math.floor(oks.length / 2)], slow: oks[Math.floor(oks.length * 0.95)], worst: oks.at(-1) }, lastAnswerAt: last, pagesLeftBehind: tabs.length, leftBehind: tabs.slice(0, 40).map((t) => `${t.name}${t.front ? " (in front)" : ""}: ${t.behind}`), by, others: extra?.others };
  record.steps[name] = out;
  say(`${name}: ${out.seconds} s; asks ${out.asks} (${out.asksFirst2s} within 2 s), refused ${out.refused429}; live lines tried ${out.liveAttempts}, opened ${out.liveOpened}, refused ${out.liveRefused}; ${out.kB} kB; frames to pages ${out.framesToPages} (presence ${out.presenceFrames}), from pages ${out.framesFromPages}; statements ${out.statements}, database ${out.databaseMs} ms, API processor ${out.apiCpuMs} ms; sign-in provider asked ${out.toSignInProvider.keys} + ${out.toSignInProvider.people}; answers ${out.answerMs.middle}/${out.answerMs.slow}/${out.answerMs.worst} ms, last at ${out.lastAnswerAt} ms; pages left behind ${out.pagesLeftBehind}${extra?.others ? `; colleagues: ${JSON.stringify(extra.others)}` : ""}`);
  return out;
}
// A colleague on another computer of the same office, whose sign-in token is new, as after a pause.
let colleague = 100;
const newcomer = async (path = "/auth/me") => { colleague += 1; const a = await ask(null, path, { token: tokenFor(server.port, 1, colleague, { seconds: 60 }) }); return a.status; };

const kinds = args["one-tab"] ? ["diary"] : ["diary", "dayboard", "desk"];
const all = [];
for (let n = 1; n <= N; n += 1) { const c = new Computer(n); c.key = base; kinds.forEach((kind, k) => { all.push(new Tab(c, kind, args["one-tab"] !== undefined || n % kinds.length === k)); }); }
say(`${N} computers, ${all.length} pages, clients as ${clients}, code ${record.tree}`);
for (const tab of all) { tab.start(); await wait(150); }
await wait(20_000);
// The pages were opened from addresses of their own, so that the opening uses up nobody's share. From now on the office has one address, as behind one router.
office = "203.0.113.7";
for (const tab of all) tab.agent.destroy();
const steps = (args.steps ?? "quiet,edit,release").split(",");
const [booking] = await rows(`SELECT id, title FROM bookings WHERE venue_id = $1 AND kind = 'ink' AND starts_at > now() + interval '1 day' AND id::text ~ '^.{14}[1-8].{4}[89ab]' ORDER BY starts_at LIMIT 1`, [V]);
let turn = 0;
const edit = async () => {
  turn += 1;
  const a = await ask(null, `/bookings/${booking.id}`, { method: "PATCH", body: { title: `${booking.title.slice(0, 60)} ${turn}` }, token: tokenFor(server.port, 1, 90 + turn, { seconds: 60 }), headers: { "idempotency-key": crypto.randomUUID() } });
  return a;
};
for (const name of steps) {
  if (name === "quiet") await step(name, Number(args.quiet ?? 120));
  if (name === "edit" || name === "edit2") {
    await wait(61_000); // the office's minute is clean again but for its ordinary polls
    await step(name, 65, async () => {
      const a = await edit();
      if (a.status !== 200) say(`the change itself answered ${a.status}: ${a.body?.toString().slice(0, 300)}`);
      await wait(1500);
      const others = { "signs in 1.5 s later": await newcomer(), "opens the pipeline": await newcomer("/crm/pipeline"), "changes a booking": (await edit()).status };
      await wait(20_000); others["signs in 20 s later"] = await newcomer();
      return { others };
    });
  }
  if (name === "release") {
    await wait(61_000);
    // As the host does it: the new server is up before the old one is stopped, and then every line drops at once.
    const next = await api(server.port === base ? base + 5 : base);
    await step(name, 90, async () => {
      const old = server; server = next; target = next.port;
      for (const c of all) { c.computer.key = next.port; c.computer.held = null; c.held = null; }
      old.stop(); for (const line of open) line.destroy();
      await wait(3000);
      const others = { "signs in 3 s later": await newcomer(), "changes a booking": (await edit()).status };
      await wait(20_000); others["signs in 23 s later"] = await newcomer();
      return { fresh: true, others };
    });
  }
  if (name === "away") {
    const minutes = Number(args.away ?? 3);
    await wait(61_000);
    await step("away", minutes * 60, () => { target = 0; for (const line of open) line.destroy(); return {}; });
    await step("back", 90, async () => { target = server.port; await wait(31_000); return { others: { "signs in 31 s later": await newcomer() } }; });
  }
}
writeFileSync(join(OUT, `crowd-${args.label ?? "crowd"}.json`), JSON.stringify(record, null, 1));
server.stop();
await db.end();
process.exit(0);
