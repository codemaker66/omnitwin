// What one address can do in a minute, before and after, on throwaway servers of this machine: a thousand tokens of each kind on reads and on live lines,
// one token of somebody without an account for 70 s, a server that starts while the sign-in provider is away, and the enquiry form.
//   node floods.mjs --before=3611 --after=3621 --away-before=3631 --away-after=3641 --db-before=tenx_f1 --db-after=tenx_f2 --out=<folder>
import { createSign, generateKeyPairSync, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const HOME = process.env.TENX_HOME; const need = createRequire(`${process.env.TENX_TREE}/packages/api/package.json`);
const WebSocket = createRequire(need.resolve("@fastify/websocket"))("ws"); const { Client } = need("pg");
const wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const SIDES = [["before", Number(args.before), args["db-before"]], ["after", Number(args.after), args["db-after"]]];
const databases = new Map(); for (const [when, , name] of SIDES) { const c = new Client({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55631/${name}`, application_name: "watcher" }); await c.connect(); await c.query("CREATE EXTENSION IF NOT EXISTS pg_stat_statements"); databases.set(when, c); }
const statements = async (when) => Number((await databases.get(when).query("SELECT COALESCE(SUM(calls),0)::bigint AS n FROM pg_stat_statements WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database()) AND query NOT LIKE '%pg_stat_statements%'")).rows[0].n);
const side = async (port) => (await fetch(`http://127.0.0.1:${port + 3000}/`)).json();
const tally = (all) => Object.fromEntries(Object.entries(all.reduce((c, s) => { c[s] = (c[s] ?? 0) + 1; return c; }, {})).sort());
let used = 0; const address = () => { used += 1; return `198.18.${used >> 8}.${used & 255}`; };
const out = { reads: [], lines: [], long: [], away: [], enquiries: [], check: null };

// --- Tokens ------------------------------------------------------------------------------------------------------------
const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
const right = new Map(); const keyOf = (port) => { if (!right.has(port)) right.set(port, readFileSync(`${HOME}/bench/made-up-signing-key-${port}.pem`, "utf8")); return right.get(port); };
function token(key, sub, { kid = "made-up-kid", seconds = 1800 } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const words = `${b64({ alg: "RS256", kid, typ: "JWT" })}.${b64({ sub, iss: "https://clerk.made-up.test", sid: randomUUID(), iat: now - 5, nbf: now - 5, exp: now + seconds })}`;
  return `${words}.${createSign("RSA-SHA256").update(words).sign(key, "base64url")}`;
}
const colleague = (n) => `user_made_up_1_${1 + (n % 200)}`; let strangers = 0; const stranger = () => { strangers += 1; return `user_made_up_9_${strangers}`; };
const KINDS = {
  "no token": () => () => undefined,
  "words that are no token": () => () => `made-up-${randomUUID()}`,
  "forged, names a colleague": () => (i) => token(other, colleague(i)),
  "forged, names nobody here": () => () => token(other, `user_${randomUUID()}`),
  "a key nobody has heard of": () => (i) => token(other, colleague(i), { kid: `made-up-${randomUUID()}` }),
  "a colleague's, run out": (port) => (i) => token(keyOf(port), colleague(i), { seconds: -120 }),
  "good, of people without an account, all different": (port) => () => token(keyOf(port), stranger()),
  "good, of one person without an account": (port) => { const one = token(keyOf(port), stranger()); return () => one; },
  "good, of one colleague": (port) => { const one = token(keyOf(port), colleague(199)); return () => one; },
  "good, of fifty colleagues": (port) => { const all = Array.from({ length: 50 }, (_, n) => token(keyOf(port), colleague(n))); return (i) => all[i % 50]; },
};
const ask = async (port, path, from, bearer) => { const began = performance.now(); const r = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { "x-forwarded-for": from, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) } }); await r.arrayBuffer(); return { s: r.status, left: r.headers.get("x-ratelimit-remaining"), ms: performance.now() - began }; };
const some = async (count, at, one) => { let next = 0; await Promise.all(Array.from({ length: at }, async () => { while (next < count) { const i = next; next += 1; await one(i); } })); };
/** A line: opened, signed in, and closed again by whoever is first. What it was told. */
const line = (port, from, bearer) => new Promise((done) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/diary`, { headers: { "x-forwarded-for": from }, perMessageDeflate: false }); let said = "closed without a word";
  ws.on("open", () => { ws.send(JSON.stringify({ type: "auth", token: bearer ?? "" })); });
  ws.on("message", (raw) => { const m = JSON.parse(raw.toString()); if (m.type === "hello") { said = "hello"; ws.close(); } else if (m.type === "error") said = m.code; });
  ws.on("unexpected-response", (_r, x) => { said = `opening refused ${x.statusCode}`; x.resume(); ws.terminate(); done(said); });
  ws.on("close", () => { done(said); }); ws.on("error", () => undefined);
});
/** Thirty colleagues elsewhere whom the server knows; one of them asks who they are every 100 ms until stopped. */
async function elsewhere(port) {
  const people = Array.from({ length: 30 }, (_, n) => ({ bearer: token(keyOf(port), `user_made_up_1_${210 + n}`), from: address() })); for (const p of people) await ask(port, "/auth/me", p.from, p.bearer);
  const seen = []; let n = 0; let most = 0; const timer = setInterval(() => { const p = people[n % 30]; n += 1; void ask(port, "/auth/me", p.from, p.bearer).then((r) => seen.push(r)); }, 100); const look = setInterval(() => { void side(port).then((s) => { most = Math.max(most, s.counts.open); }); }, 250);
  return async () => { clearInterval(timer); clearInterval(look); await wait(1500); const ms = seen.map((r) => r.ms).sort((a, b) => a - b); return { reads: seen.length, answers: tally(seen.map((r) => r.s)), middle: Math.round(ms[ms.length >> 1]), slow: Math.round(ms[Math.floor(ms.length * 0.95)]), worst: Math.round(ms.at(-1)), databaseLines: most }; };
}
async function counted(when, port, act) {
  const a = await side(port); const q = await statements(when); const began = performance.now(); const said = await act(); const seconds = (performance.now() - began) / 1000; await wait(300);
  const z = await side(port); const d = (k) => z.seen[k] - a.seen[k];
  return { answers: tally(said), seconds: Math.round(seconds * 10) / 10, cpuMs: Math.round((z.cpu.user + z.cpu.system - a.cpu.user - a.cpu.system) / 1000), signatures: d("signaturesChecked"), asked: { keys: d("jwks"), team: d("team"), person: d("user") }, statements: (await statements(when)) - q };
}
const tell = (r) => `${JSON.stringify(r.answers)}; ${r.signatures} signatures checked; provider asked for keys ${r.asked.keys}, the team ${r.asked.team}, a person ${r.asked.person}; ${r.statements} statements; ${r.cpuMs} ms of processor in ${r.seconds} s`;

for (const [, port] of SIDES) { for (let n = 0; n < 100; n += 1) await ask(port, "/auth/me", address(), token(keyOf(port), colleague(n))); } // both are warm
// --- One check by itself -------------------------------------------------------------------------------------------------
{
  const { verifyJwt } = await import(pathToFileURL(need.resolve("@clerk/backend/jwt")).href); const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 }); const key = { ...publicKey.export({ format: "jwk" }), kid: "k", alg: "RS256", use: "sig" };
  const runs = []; for (let round = 0; round < 7; round += 1) { const all = Array.from({ length: 1000 }, () => token(round % 2 ? privateKey : other, colleague(1), { kid: "k" })); const c = process.cpuUsage(); for (const one of all) await verifyJwt(one, { key }).catch(() => undefined); const d = process.cpuUsage(c); runs.push((d.user + d.system) / 1e6); }
  runs.sort((a, b) => a - b); out.check = runs; console.log(`CHECK one signature: ${runs[3].toFixed(3)} ms of processor (${runs[0].toFixed(3)} to ${runs[6].toFixed(3)}, seven rounds of a thousand)`);
}
// --- A thousand of each kind from one address ----------------------------------------------------------------------------
for (const [kind, make] of Object.entries(KINDS)) for (let round = kind === "forged, names a colleague" || kind === "good, of one person without an account" ? 0 : 1; round < 3; round += 1) for (const [when, port] of SIDES) {
  const of = make(port); const all = Array.from({ length: 1000 }, (_, i) => of(i)); const from = address(); const stop = round === 2 ? await elsewhere(port) : null;
  const r = await counted(when, port, async () => { const said = []; await some(1000, 50, async (i) => { said.push((await ask(port, "/auth/me", from, all[i])).s); }); return said; });
  if (stop) { await wait(1500); r.elsewhere = await stop(); } out.reads.push({ kind, round, when, ...r });
  console.log(`READS 1,000, ${kind}, ${when}: ${tell(r)}${r.elsewhere ? `; colleagues elsewhere ${JSON.stringify(r.elsewhere)}` : ""}`);
}
for (const [when, port] of SIDES) {
  const texts = Array.from({ length: 1000 }, (_, i) => token(other, colleague(i))); const from = address(); const lines = [];
  while (lines.length < 1000) lines.push(...await Promise.all(Array.from({ length: 50 }, () => new Promise((ok, no) => { const l = connect(port, "127.0.0.1"); l.once("connect", () => ok(l)); l.once("error", no); }))));
  const r = await counted(when, port, () => Promise.all(lines.map((l, i) => new Promise((done) => { let b = ""; const over = () => done(/^HTTP\/1\.1 (\d+)/u.exec(b)?.[1] ?? "cut"); l.on("data", (d) => { b += d.toString("latin1"); }); l.on("close", over); l.on("error", over); l.write(`GET /auth/me HTTP/1.1\r\nHost: api\r\nX-Forwarded-For: ${from}\r\nAuthorization: Bearer ${texts[i]}\r\nConnection: close\r\n\r\n`); }))));
  out.reads.push({ kind: "forged, names a colleague, all in one moment", when, ...r }); console.log(`READS 1,000 in one moment, forged, names a colleague, ${when}: ${tell(r)}`);
}
for (const kind of ["words that are no token", "forged, names a colleague", "a key nobody has heard of", "good, of people without an account, all different", "good, of one person without an account", "good, of one colleague", "good, of fifty colleagues"]) for (const [when, port] of SIDES) {
  const of = KINDS[kind](port); const all = Array.from({ length: 1000 }, (_, i) => of(i)); const from = address(); const stop = await elsewhere(port);
  const r = await counted(when, port, async () => { const said = []; await some(1000, 25, async (i) => { said.push(await line(port, from, all[i])); }); return said; });
  await wait(1000); r.elsewhere = await stop(); out.lines.push({ kind, when, ...r }); console.log(`LINES 1,000, ${kind}, ${when}: ${tell(r)}; colleagues elsewhere ${JSON.stringify(r.elsewhere)}`);
}
// --- One token of somebody without an account, ten a second for 70 s --------------------------------------------------------
for (const what of ["reads", "lines"]) out.long.push(...await Promise.all(SIDES.map(async ([when, port]) => {
  const one = token(keyOf(port), stranger()); const from = address(); const stop = await elsewhere(port);
  const r = await counted(when, port, async () => { const said = []; const all = []; for (let i = 0; i < 700; i += 1) { all.push((what === "reads" ? ask(port, "/auth/me", from, one).then((x) => x.s) : line(port, from, one)).then((x) => { said.push(x); })); await wait(100); } await Promise.all(all); return said; });
  r.elsewhere = await stop(); console.log(`LONG ${what}, one person without an account, ten a second for 70 s, ${when}: ${tell(r)}; colleagues elsewhere ${JSON.stringify(r.elsewhere)}`); return { what, when, ...r };
})));
// --- A server that starts while the provider is away ------------------------------------------------------------------------
out.away.push(...await Promise.all([["before", Number(args["away-before"])], ["after", Number(args["away-after"])]].map(async ([when, port]) => {
  const office = async (reads) => { const from = address(); const said = []; const people = Array.from({ length: 20 }, (_, n) => token(keyOf(port), colleague(n + used % 100))); await some(20 * reads, 100, async (i) => { said.push((await ask(port, "/auth/me", from, people[i % 20])).s); }); return { answers: tally(said), leftToTheAddress: Number((await ask(port, "/auth/me", from)).left) + 1 }; };
  const during = await office(3); await fetch(`http://127.0.0.1:${port + 1000}/up`); const back = Date.now();
  let s = await side(port); while ((s.seen.jwks === 0 || s.seen.team === 0) && Date.now() - back < 45_000) { await wait(250); s = await side(port); } const heldAfter = Math.round((Date.now() - back) / 1000); await wait(1500);
  const after = await office(14); console.log(`AWAY at the start, ${when}: twenty colleagues, three reads each ${JSON.stringify(during)}; keys and team held ${heldAfter} s after the provider was back; then fourteen reads each ${JSON.stringify(after)}`); return { when, during, heldAfter, after };
})));
// --- The enquiry form -------------------------------------------------------------------------------------------------------
for (const [when, port] of SIDES) {
  const from = address(); const said = { "without a token": [], "with a colleague's": [] }; let words = "";
  for (let i = 0; i < 80; i += 1) {
    const signed = i % 2 === 1; const r = await fetch(`http://127.0.0.1:${port}/public/enquiries`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": from, ...(signed ? { authorization: `Bearer ${token(keyOf(port), colleague(i))}` } : {}) }, body: JSON.stringify({ venueSlug: args.slug, source: "website", email: `guest-${i}@example.test`, eventType: "wedding" }) });
    const text = await r.text(); said[signed ? "with a colleague's" : "without a token"].push(r.status); if (r.status !== 201) words = text.slice(0, 260);
  }
  const all = tally(Object.values(said).flat()); out.enquiries.push({ when, all, words }); console.log(`ENQUIRIES 80 in one hour from one network, every second one with a colleague's token, ${when}: ${JSON.stringify(all)}; the last refusal: ${words}`);
}
writeFileSync(join(args.out, "floods.json"), JSON.stringify(out, null, 1));
process.exit(0);
