// Virtual time, a stand-in for the provider (no network at all), really signed tokens,
// the real library, the real verifySignIn and resolveWsUser of whichever tree is the working directory (packages/api).
// Import this FIRST: it puts the clock and fetch in place before the library binds them.
import { createSign, generateKeyPairSync } from "node:crypto";
import { pathToFileURL } from "node:url";

const realSetTimeout = globalThis.setTimeout, realImmediate = globalThis.setImmediate, RealDate = globalThis.Date;
const wait = (ms) => new Promise((r) => realSetTimeout(r, ms));

// --- virtual time ---
let now = 1_800_000_000_000;
let seq = 0;
const timers = new Map();
class VirtualDate extends RealDate { constructor(...a) { if (a.length === 0) super(now); else super(...a); } static now() { return now; } }
globalThis.Date = VirtualDate;
const plan = (fn, ms, args, every) => {
  const id = ++seq;
  const t = { id, at: now + Math.max(0, Number(ms) || 0), every, fn: () => fn(...args), ref() { return t; }, unref() { return t; }, hasRef() { return true; }, [Symbol.toPrimitive]() { return id; } };
  timers.set(id, t); return t;
};
const drop = (t) => { if (t !== undefined && t !== null) timers.delete(typeof t === "number" ? t : t.id); };
export const real = { wait, now: () => RealDate.now() };
export function virtual() {
  globalThis.setTimeout = (fn, ms, ...a) => plan(fn, ms, a, null);
  globalThis.setInterval = (fn, ms, ...a) => plan(fn, ms, a, Math.max(1, ms));
  globalThis.clearTimeout = drop; globalThis.clearInterval = drop;
}
export const clock = () => now;
export const timersWaiting = () => timers.size;
/** A step of the wall clock alone, as an NTP correction makes it: timers do not move. */
export const stepClock = (ms) => { now += ms; for (const t of timers.values()) t.at += ms; };
// A signature is checked on a thread of its own, which no clock here knows of: it is given real time to end.
export async function settle(rounds = 3) { for (let i = 0; i < rounds; i++) { for (let j = 0; j < 12; j++) await new Promise((r) => realImmediate(r)); await wait(3); } }
/** The same as advance(), with the caller's own way of letting promises settle. */
export async function step(ms, flush) {
  const end = now + ms; await flush();
  for (;;) {
    let next = null;
    for (const t of timers.values()) if (t.at <= end && (next === null || t.at < next.at || (t.at === next.at && t.id < next.id))) next = t;
    if (next === null) break;
    now = Math.max(now, next.at); if (next.every === null) timers.delete(next.id); else next.at = now + next.every;
    next.fn(); await flush();
  }
  now = Math.max(now, end);
}
export async function advance(ms) {
  const end = now + ms;
  for (;;) {
    await settle();
    let next = null;
    for (const t of timers.values()) if (t.at <= end && (next === null || t.at < next.at || (t.at === next.at && t.id < next.id))) next = t;
    if (next === null) break;
    now = Math.max(now, next.at);
    if (next.every === null) timers.delete(next.id); else next.at = now + next.every;
    next.fn();
  }
  now = Math.max(now, end); await settle();
}
/** Runs time on until this promise is settled; says how long it took by the virtual clock. */
export async function timed(promise, most = 120_000) {
  const began = now; let done = false, at = 0, value, error;
  promise.then((v) => { done = true; at = now; value = v; }, (e) => { done = true; at = now; error = e; });
  await settle();
  while (!done && now - began < most) {
    await settle(8); if (done) break;
    let next = Infinity; for (const t of timers.values()) next = Math.min(next, t.at);
    if (next === Infinity) { let i = 0; for (; i < 1_000 && !done && timers.size === 0; i++) { await settle(1); await wait(7); } if (i === 1_000) break; continue; }
    await advance(Math.max(0, Math.min(next - now, most)));
  }
  if (!done) return { ms: null, hung: true };
  return { ms: at - began, value, error };
}

// --- the provider ---
const pairs = new Map();
export function pair(name) {
  if (!pairs.has(name)) { const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 }); pairs.set(name, { publicKey, pem: privateKey.export({ type: "pkcs8", format: "pem" }).toString() }); }
  return pairs.get(name);
}
export const provider = {
  after: 0,             // ms until any answer
  afterOf: {},          // per kind: keys, one, team
  mood: "well",         // well | silent | {status} | "breaks"
  breakEvery: 0,        // every nth connection breaks
  readsAt: "question",  // the moment the answer is made up: question | answer
  people: new Map(), keys: new Set(["key_1"]),
  listLag: null,        // (id) => person, when the list knows something older than the single read
  asked: [], open: 0,
  keysAnswer: null,
  person(id, o = {}) { const p = { email: `${id}@stand-in.test`, verified: true, banned: false, locked: false, ...o }; provider.people.set(id, p); return p; },
};
const userJson = (id, p) => ({ id, object: "user", primary_email_address_id: "em_1", banned: p.banned, locked: p.locked,
  email_addresses: [{ id: "em_1", object: "email_address", email_address: p.email, linked_to: [], verification: { status: p.verified ? "verified" : "unverified", strategy: "email_code" } }],
  phone_numbers: [], web3_wallets: [], external_accounts: [], created_at: 1, updated_at: 1 });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let connections = 0;
globalThis.fetch = async (input) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname !== "api.clerk.com") throw new Error(`the harness never leaves this machine: ${url.hostname}`);
  const kind = url.pathname === "/v1/jwks" ? "keys" : url.pathname === "/v1/users" ? "team" : url.pathname === "/v1/users/count" ? "count" : "one";
  provider.asked.push({ kind, at: now, id: kind === "one" ? decodeURIComponent(url.pathname.slice("/v1/users/".length)) : undefined, ids: kind === "team" ? url.searchParams.getAll("user_id") : undefined });
  const answer = () => {
    if (provider.mood !== "well") return json({ errors: [] }, provider.mood.status);
    if (kind === "keys") {
      const keys = [...provider.keys].map((n) => ({ ...pair(n).publicKey.export({ format: "jwk" }), kid: n, alg: "RS256", use: "sig" }));
      return provider.keysAnswer === null ? json({ keys }) : provider.keysAnswer(keys);
    }
    if (kind === "count") return json({ object: "total_count", total_count: provider.people.size });
    if (kind === "team") return json(url.searchParams.getAll("user_id").flatMap((id) => { const p = provider.listLag === null ? provider.people.get(id) : provider.listLag(id); return p === undefined ? [] : [userJson(id, p)]; }));
    const id = decodeURIComponent(url.pathname.slice("/v1/users/".length)); const p = provider.people.get(id);
    return p === undefined ? json({ errors: [{ code: "resource_not_found", message: "not found" }] }, 404) : json(userJson(id, p));
  };
  connections += 1; const nth = connections;
  provider.open += 1;
  try {
    if (provider.mood === "silent") await new Promise(() => undefined);
    const early = provider.readsAt === "question" ? answer() : null;
    const ms = provider.afterOf[kind] ?? provider.after;
    if (ms > 0) await new Promise((r) => { plan(r, ms, [], null); });
    if (provider.mood === "breaks" || (provider.breakEvery > 0 && nth % provider.breakEvery === 0)) throw new TypeError("fetch failed");
    return early ?? answer();
  } finally { provider.open -= 1; }
};

const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
export const claimsOf = (sub, over = {}) => { const s = Math.floor(now / 1000); return { sub, iss: "https://clerk.stand-in.test", sid: "sess_1", azp: "https://stand-in.test", iat: s - 5, nbf: s - 5, exp: s + 60, ...over }; };
export function signed(head, body, key = "key_1") { const words = `${b64(head)}.${b64(body)}`; return `${words}.${createSign("RSA-SHA256").update(words).sign(pair(key).pem, "base64url")}`; }
export const token = (sub, { kid = "key_1", key = kid, claims = {}, head = {} } = {}) => signed({ alg: "RS256", typ: "JWT", kid, ...head }, claimsOf(sub, claims), key);

// --- our database: one person per question, always the same row; every question counted ---
export const database = { asked: 0, rows: [{ id: "u1", email: "a@stand-in.test", name: "A", role: "admin", platformRole: "none", venueId: "v1", clerkId: "user_a" }], silent: false };
const chain = () => { const c = { from: () => c, where: () => c, orderBy: () => c, limit: async () => { database.asked += 1; if (database.silent) await new Promise(() => undefined); return database.rows; } }; return c; };
export const db = { select: () => chain() };

process.env.CLERK_SECRET_KEY = "sk_test_stand_in"; delete process.env.CLERK_JWT_KEY; delete process.env.NODE_ENV;
process.env.DOTENV_CONFIG_PATH = new URL("./none.env", import.meta.url).pathname;
const from = (path) => import(pathToFileURL(`${process.cwd()}/src/${path}`).href);
export const tree = process.env.TREE ?? "after";
export async function load() {
  const auth = await from("middleware/auth.ts"); const email = await from("middleware/clerk-email.ts");
  auth.setAuthDb(db);
  const more = tree === "after" ? { keys: await from("middleware/clerk-keys.ts"), ready: await from("middleware/sign-in-ready.ts") } : {};
  await import("@clerk/backend").catch(() => undefined);
  virtual();
  return { ...auth, ...email, ...more,
    ask: (t) => auth.verifySignIn({ headers: { authorization: `Bearer ${t}` } }),
    word: (o) => o.hung ? "NO ANSWER" : o.error !== undefined ? `THROWS ${o.error.name}: ${o.error.message}` : o.value.ok ? "IN" : `${o.value.status} ${o.value.body.code}` };
}
export const importWs = () => from("ws/layout-socket.ts");
export const said = [];
console.error = (...a) => { said.push(a.join(" ")); };
process.on("unhandledRejection", (e) => { console.log("!! UNHANDLED REJECTION", e); process.exitCode = 1; });
export const out = (...a) => process.stdout.write(`${a.join(" ")}\n`);
export const end = () => { process.exit(process.exitCode ?? 0); };
