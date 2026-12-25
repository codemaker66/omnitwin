// The first request after a pause: today's code and "keys kept", turn about on one machine.
//   node measure.mjs --now=<checkout> --kept=<checkout> --db=<database> [--rounds=4] [--goes=3] [--real=yes] [--delay=11] [--connect=85] [--until=<minutes>]
import { fork } from "node:child_process";
import { createSign } from "node:crypto";
import { openSync, readFileSync, writeFileSync } from "node:fs";
import { Agent, request } from "node:http";
import { dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const HOME = (process.env.TENX_HOME ?? here).replaceAll("\\", "/"), OUT = process.env.TENX_OUT ?? `${HOME}/results`, LOGS = process.env.TENX_LOGS ?? `${HOME}/logs`;
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const rounds = Number(args.rounds ?? 4), goes = Number(args.goes ?? 3), IDLE = Number(args.idle ?? 3000), stopAt = performance.now() + Number(args.until ?? 12) * 60_000;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const V = "7a000000-0000-4000-8000-000000000001";
const SIX = ["/notifications/unread-count", "/notifications", "/enquiries/reply-alarm", "/enquiries?limit=50", "/crm/pipeline?order=due", "/crm/pipeline/value"];
const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
let turn = 0;
async function start(name, tree, port, pool) {
  const began = performance.now();
  const child = fork(`${HOME}/bench/stack.mjs`, [`--db=${args.db}`, `--port=${port}`, "--clerk=298,294", `--delay=${args.delay ?? 11}`, `--connect=${args.connect ?? 85}`, `--prod-pool=${pool}`],
    { cwd: `${tree}/packages/api`, execArgv: ["--import", "tsx", "--import", pathToFileURL(`${here}/clock.mjs`).href], stdio: ["ignore", "pipe", openSync(`${LOGS}/stack-${port}.log`, "a"), "ipc"] });
  let ahead = 0, next = 0; const waiting = new Map();
  child.on("message", (m) => { waiting.get(m.re)?.(m); waiting.delete(m.re); });
  await new Promise((ok, no) => { let text = ""; child.stdout.on("data", (d) => { text += d; if (text.includes('"ready":true')) ok(); }); child.on("exit", (c) => no(new Error(`the stack ${name} ended (${c}): ${text.slice(-600)}`))); });
  const readyMs = performance.now() - began;
  const key = readFileSync(`${HOME}/bench/made-up-signing-key-${port}.pem`, "utf8");
  const agent = new Agent({ keepAlive: true, maxSockets: 32 });
  const tell = (m) => new Promise((done) => { const id = ++next; waiting.set(id, done); child.send({ ...m, id }); }).then((r) => { ahead = r.ahead; return r; });
  const token = (member) => { const now = Math.floor((Date.now() + ahead) / 1000); const words = `${b64({ alg: "RS256", kid: "made-up-kid", typ: "JWT" })}.${b64({ sub: `user_made_up_1_${member}`, iss: "https://clerk.made-up.test", sid: `sess_made_up_${member}`, iat: now - 5, nbf: now - 5, exp: now + 60 })}`; return `${words}.${createSign("RSA-SHA256").update(words).sign(key, "base64url")}`; };
  const ask = (path, bearer) => { turn += 1; const t = turn; return new Promise((done) => {
    const at = performance.now();
    const r = request({ host: "127.0.0.1", port, path, agent, headers: { authorization: `Bearer ${bearer}`, "x-forwarded-for": `10.${(t >> 16) & 255}.${(t >> 8) & 255}.${t & 255}` } }, (res) => { res.resume(); res.on("end", () => done({ status: res.statusCode, ms: performance.now() - at })); });
    r.on("error", () => done({ status: 0, ms: performance.now() - at })); r.end(); }); };
  const connections = async () => (await (await fetch(`http://127.0.0.1:${port + 3000}/`)).json()).counts.connections;
  /** one = who am I; desk = six reads at one moment; page = who am I, then the six. */
  const go = async (shape, member) => {
    await tell({ clear: true }); const before = await connections(), bearer = token(member), at = performance.now();
    const me = shape === "desk" ? null : await ask("/auth/me", bearer);
    const six = shape === "one" ? [] : await Promise.all(SIX.map((p) => ask(p, bearer)));
    const whole = performance.now() - at; const seen = await tell({});
    const all = [...(me === null ? [] : [me]), ...six];
    const checks = Object.fromEntries(seen.checks.map((c) => [c.path.split("?")[0], c.ms]));
    return { whole, me: me?.ms ?? null, six: six.map((x) => x.ms), checks, refused: all.filter((x) => x.status !== 200).length, opened: await connections() - before, asked: { keys: seen.calls.filter((c) => c === "keys").length, person: seen.calls.filter((c) => c === "person").length } };
  };
  return { name, readyMs, tell, go, stop: () => new Promise((done) => { agent.destroy(); child.removeAllListeners("exit"); child.on("exit", done); child.kill(); }) };
}
const rows = []; const save = () => writeFileSync(`${OUT}/signin.json`, JSON.stringify({ taken: new Date().toISOString(), args, rows }, null, 0));
const note = (round, name, state, shape, r) => { rows.push({ round, name, state, shape, ...r }); };
const trees = { now: args.now, kept: args.kept };

// --- With a real clock and production's own rest (60 s): one go each, beside the rest of the job ---
const real = args.real === "yes" ? (async () => {
  const pair = [await start("now", trees.now, 3625, 60_000), await start("kept", trees.kept, 3626, 60_000)];
  for (const s of pair) await s.go("page", 30);
  for (const s of pair) note(0, s.name, "real: warm", "page", await s.go("page", 30));
  await sleep(63_000); for (const s of pair) note(0, s.name, "real: 63 s of rest", "page", await s.go("page", 30));
  await sleep(305_000); for (const s of pair) note(0, s.name, "real: 305 s of rest", "page", await s.go("page", 30));
  for (const s of pair) await s.stop(); save();
})() : Promise.resolve();

const STATES = {
  "warm": { shapes: ["one", "desk", "page"], prepare: async (s, m) => { await s.go("page", m); } },
  "keys run out": { shapes: ["one"], prepare: async (s, m, other) => { await s.go("desk", other); await s.tell({ travel: 301_000 }); await s.go("one", other); await s.tell({ skip: 200_000 }); await s.go("one", m); await s.tell({ skip: 101_000 }); } },
  "person's details run out": { shapes: ["one"], prepare: async (s, m, other) => { await s.go("desk", other); await s.tell({ travel: 301_000 }); await s.go("one", other); } },
  "both run out, connections held": { shapes: ["one", "desk", "page"], prepare: async (s, m, other) => { await s.go("desk", other); await s.tell({ travel: 301_000 }); } },
  "connections closed": { shapes: ["one", "desk", "page"], rest: true, prepare: async (s, m) => { await s.go("page", m); await s.tell({ travel: 61_000 }); } },
  "everything: five minutes of rest": { shapes: ["one", "desk", "page"], rest: true, prepare: async (s) => { await s.tell({ travel: 301_000 }); } },
};
let n = 0;
for (let round = 1; round <= rounds && performance.now() < stopAt; round += 1) {
  // A server start: the first page at once (odd rounds) or two seconds after it is ready (even rounds).
  const pair = [];
  for (const name of round % 2 ? ["now", "kept"] : ["kept", "now"]) { const s = await start(name, trees[name], name === "now" ? 3623 : 3624, IDLE); if (round % 2 === 0) await sleep(2000); note(round, name, round % 2 ? "server start, at once" : "server start, 2 s later", "page", await s.go("page", 1)); pair.push(s); }
  await Promise.all(pair.map(async (s) => { for (let m = 2; m <= 6; m += 1) await s.go("desk", m); }));
  for (let g = 0; g < goes; g += 1) {
    for (const [state, { shapes, prepare, rest }] of Object.entries(STATES)) for (const shape of shapes) {
      n += 1; const m = 2 + (n % 17), other = 20 + (n % 17);
      await Promise.all(pair.map((s) => prepare(s, m, other)));
      if (rest) await sleep(IDLE + 500);
      for (const s of n % 2 ? pair : [...pair].reverse()) note(round, s.name, state, shape, await s.go(shape, m));
    }
    // Somebody with an invitation to another venue still waiting, beside somebody without one; both warm.
    for (const shape of ["one", "desk"]) for (const s of pair) { await s.go("desk", 40); note(round, s.name, "warm, no invitation waiting", shape, await s.go(shape, 40)); await s.go(shape, 39); note(round, s.name, "warm, an invitation waiting", shape, await s.go(shape, 39)); }
    save();
    if (performance.now() > stopAt) break;
  }
  for (const s of pair) await s.stop();
}
await real; save();

const tidy = (all) => { const s = all.filter((x) => x !== null && x !== undefined).sort((a, b) => a - b); if (s.length === 0) return "-"; const at = (q) => Math.round(s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]); return `${at(0.5)} (${at(0)}-${at(0.9)}-${at(1)})`; };
const mean = (all) => Math.round(all.reduce((a, b) => a + b, 0) / all.length * 10) / 10;
console.log("ms: middle (fastest-90th-slowest)");
console.log(["state", "shape", "version", "n", "whole", "who am I", "last of six", "check: who am I", "check: enquiries", "connections opened", "keys asked", "person asked", "not 200"].join(" | "));
for (const key of new Set(rows.map((r) => `${r.state}|${r.shape}`))) for (const name of ["now", "kept"]) {
  const [state, shape] = key.split("|"); const own = rows.filter((r) => r.state === state && r.shape === shape && r.name === name); if (own.length === 0) continue;
  console.log([state, shape, name, own.length, tidy(own.map((r) => r.whole)), tidy(own.map((r) => r.me)), tidy(own.map((r) => r.six.length ? Math.max(...r.six) : null)), tidy(own.map((r) => r.checks["/auth/me"])), tidy(own.map((r) => r.checks["/enquiries"])), mean(own.map((r) => r.opened)), mean(own.map((r) => r.asked.keys)), mean(own.map((r) => r.asked.person)), own.reduce((a, r) => a + r.refused, 0)].join(" | "));
}
process.exit(0);
