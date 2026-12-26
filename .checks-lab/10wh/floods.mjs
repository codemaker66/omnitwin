// What one address can do in a minute, before and after at the same time, on throwaway servers of this machine: ten kinds of senders, each with a thousand reads, a thousand sign-ins on live lines, or both,
// a hundred and fifty a second (the second reader's table, all of its rows, twice); a thousand forged tokens in one moment; somebody without an account for 70 s; a server that starts while the sign-in
// provider is away; and the enquiry form. The rule fixed before: no row more than a tenth above before, except what somebody on the team is let in.
//   node floods.mjs --before=3611 --after=3621 --away-before=3631 --away-after=3641 --db-before=tenx_f1 --db-after=tenx_f2 --out=<folder>
import { createSign, generateKeyPairSync, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Agent, get } from "node:http";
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
const transactions = async (when) => Number((await databases.get(when).query("SELECT COALESCE(SUM(calls),0)::bigint AS n FROM pg_stat_statements WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database()) AND query ~* '^begin'")).rows[0].n);
const out = { table: [], reads: [], long: [], away: [], enquiries: [], check: null }; let bad = 0;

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
let turn = 0; // one person for each trial, so that nobody's minute is begun already
const KINDS = {
  "no token": () => () => undefined,
  "words that are no token": () => () => `made-up-${randomUUID()}`,
  "forged, naming a colleague": () => (i) => token(other, colleague(i)),
  "forged, naming nobody here": () => () => token(other, `user_${randomUUID()}`),
  "a key nobody has heard of": () => (i) => token(other, colleague(i), { kid: `made-up-${randomUUID()}` }),
  "a colleague's, run out": (port) => (i) => token(keyOf(port), colleague(i), { seconds: -120 }),
  "one stranger with a free account": (port) => { const one = token(keyOf(port), stranger()); return () => one; },
  "one client, one token": (port) => { const one = token(keyOf(port), `client_made_up_1_${1 + turn}`); return () => one; },
  "one colleague, one token": (port) => { const one = token(keyOf(port), `user_made_up_1_${240 + (turn % 20)}`); return () => one; },
  "one colleague, a new token each time": (port) => { const who = `user_made_up_1_${240 + (turn % 20)}`; return () => token(keyOf(port), who); },
};
const ask = async (port, path, from, bearer) => { const began = performance.now(); const r = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { "x-forwarded-for": from, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) } }); await r.arrayBuffer(); return { s: r.status, left: r.headers.get("x-ratelimit-remaining"), ms: performance.now() - began }; };
const some = async (count, at, one) => { let next = 0; await Promise.all(Array.from({ length: at }, async () => { while (next < count) { const i = next; next += 1; await one(i); } })); };
/** A line: opened, signed in, and closed again by whoever is first. What it was told. */
const line = (port, from, bearer, path = "/ws/diary") => new Promise((done) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers: { "x-forwarded-for": from }, perMessageDeflate: false }); let said = "closed without a word";
  ws.on("open", () => { ws.send(JSON.stringify({ type: "auth", token: bearer ?? "none", presence: false })); });
  ws.on("message", (raw) => { const m = JSON.parse(raw.toString()); if (m.type === "hello" || m.type === "authenticated") { said = "let in"; ws.close(); } else if (m.type === "error") said = m.code; });
  ws.on("unexpected-response", (_r, x) => { said = `opening ${x.statusCode}`; x.resume(); ws.terminate(); done(said); });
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
// --- The table: a thousand of each kind from one address --------------------------------------------------------------------
const agents = new Map(); const agentOf = (from) => { if (!agents.has(from)) agents.set(from, new Agent({ keepAlive: true, maxSockets: 250 })); return agents.get(from); };
const read = (port, from, bearer) => new Promise((done) => {
  const r = get({ host: "127.0.0.1", port, path: "/auth/me", agent: agentOf(from), headers: { "x-forwarded-for": from, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) } }, (a) => { a.resume(); a.once("end", () => { done(a.statusCode); }); });
  r.once("error", (e) => { done(e.code ?? "error"); });
});
/** `count` of them, a hundred and fifty a second, none waiting for another. */
const stream = async (count, one, each = 1000 / 150) => { const began = performance.now(); const all = []; for (let i = 0; i < count; i += 1) { const due = began + i * each; if (due > performance.now()) await wait(due - performance.now()); all.push(one(i)); } return Promise.all(all); };
const PATHS = ["/ws/configurations/11111111-1111-4111-8111-111111111111", "/ws/diary"];
const COUNT = Number(args.count ?? 1000); // fewer only to try the script itself
const SHOWN = ["let through", "signatures", "keys asked", "people asked", "statements", "transactions"];
for (const kind of Object.keys(KINDS)) for (const what of ["reads", "lines", "both"]) {
  const sums = { before: SHOWN.map(() => 0), after: SHOWN.map(() => 0) }; const said = { before: [], after: [] };
  for (let round = 1; round <= 2; round += 1) {
    turn += 1;
    await Promise.all(SIDES.map(async ([when, port]) => {
      const of = KINDS[kind](port); const all = Array.from({ length: COUNT }, (_, i) => of(i)); const from = address();
      const [a, q, t] = [await side(port), await statements(when), await transactions(when)];
      const [reads, lines] = await Promise.all([what === "lines" ? [] : stream(COUNT, (i) => read(port, from, all[i])), what === "reads" ? [] : stream(COUNT, (i) => line(port, from, all[i], PATHS[i % 2]))]);
      await wait(300); const z = await side(port); const d = (k) => z.seen[k] - a.seen[k];
      const through = reads.filter((one) => one !== 429).length + lines.filter((one) => one !== "opening 429" && one !== "RATE_LIMITED").length;
      const row = [through, d("signaturesChecked"), d("jwks"), d("user"), (await statements(when)) - q, (await transactions(when)) - t];
      row.forEach((n, i) => { sums[when][i] += n; }); said[when].push(`${reads.length ? `reads ${JSON.stringify(tally(reads))}` : ""}${lines.length ? ` lines ${JSON.stringify(tally(lines))}` : ""}`);
      out.table.push({ kind, what, round, when, through, reads: tally(reads), lines: tally(lines), numbers: Object.fromEntries(SHOWN.map((name, i) => [name, row[i]])) });
      agentOf(from).destroy(); agents.delete(from);
    }));
  }
  const team = kind.startsWith("one colleague"); const over = SHOWN.filter((_, i) => sums.after[i] > Math.max(sums.before[i] * 1.1, sums.before[i] + 3));
  console.log(`TABLE | ${kind} | ${what} | ${SHOWN.map((name, i) => `${name} ${sums.before[i] / 2} / ${sums.after[i] / 2}`).join(" | ")} |${over.length === 0 ? "" : team ? ` a colleague let in: more of ${over.join(", ")}` : ` MORE THAN A TENTH ABOVE BEFORE: ${over.join(", ")}`}`);
  if (over.length > 0 && !team) { bad += 1; for (const when of ["before", "after"]) console.log(`      ${when}: ${said[when].join("; ")}`); }
}
for (const [when, port] of SIDES) {
  const texts = Array.from({ length: 1000 }, (_, i) => token(other, colleague(i))); const from = address(); const lines = [];
  while (lines.length < 1000) lines.push(...await Promise.all(Array.from({ length: 50 }, () => new Promise((ok, no) => { const l = connect(port, "127.0.0.1"); l.once("connect", () => ok(l)); l.once("error", no); }))));
  const r = await counted(when, port, () => Promise.all(lines.map((l, i) => new Promise((done) => { let b = ""; const over = () => done(/^HTTP\/1\.1 (\d+)/u.exec(b)?.[1] ?? "cut"); l.on("data", (d) => { b += d.toString("latin1"); }); l.on("close", over); l.on("error", over); l.write(`GET /auth/me HTTP/1.1\r\nHost: api\r\nX-Forwarded-For: ${from}\r\nAuthorization: Bearer ${texts[i]}\r\nConnection: close\r\n\r\n`); }))));
  out.reads.push({ kind: "forged, names a colleague, all in one moment", when, ...r }); console.log(`READS 1,000 in one moment, forged, names a colleague, ${when}: ${tell(r)}`);
}
if (out.reads[1].signatures > out.reads[0].signatures * 1.1 + 3) { bad += 1; console.log("READS in one moment: MORE THAN A TENTH ABOVE BEFORE"); }
// --- One token of somebody without an account, ten reads and ten lines a second for 70 s -------------------------------------
out.long.push(...await Promise.all(SIDES.map(async ([when, port]) => {
  const one = token(keyOf(port), stranger()); const from = address(); const stop = await elsewhere(port);
  const r = await counted(when, port, async () => { const said = []; const all = []; for (let i = 0; i < 700; i += 1) { all.push(ask(port, "/auth/me", from, one).then((x) => { said.push(`read ${x.s}`); }), line(port, from, one).then((x) => { said.push(`line ${x}`); })); await wait(100); } await Promise.all(all); return said; });
  r.elsewhere = await stop(); console.log(`LONG reads and lines, one person without an account, ten of each a second for 70 s, ${when}: ${tell(r)}; colleagues elsewhere ${JSON.stringify(r.elsewhere)}`); return { when, ...r };
})));
if (out.long[1].statements > out.long[0].statements * 1.1 + 3 || out.long[1].signatures > out.long[0].signatures * 1.1 + 3) { bad += 1; console.log("LONG: MORE THAN A TENTH ABOVE BEFORE"); }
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
if (JSON.stringify(out.enquiries[0].all) !== JSON.stringify(out.enquiries[1].all) || out.enquiries[1].all["201"] !== 60) { bad += 1; console.log("ENQUIRIES: not sixty before and after"); }
writeFileSync(join(args.out, "floods.json"), JSON.stringify(out, null, 1));
console.log(bad === 0 ? "GATE floods: met in every row" : `GATE floods: NOT met, ${bad}`);
process.exit(bad === 0 ? 0 : 1);
